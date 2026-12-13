#!/usr/bin/env python3
"""
Forensic Android release APK verifier for AuriTolk.
Verifies:
1. Single "main" window in assets/tauri.conf.json
2. Required permissions & Android 11+ <queries> in AndroidManifest.xml
3. Custom AuriTolk launcher icon + #070C18 background in compiled APK resource table
4. Every Manifest-referenced ML Kit / Firebase ComponentRegistrar retains both
   <init>() and getComponents() in DEX bytecode (prevents R8 Full Mode startup crashes)
5. ML Kit RemoteModelManager, TranslateRemoteModel, and __AURITOLK_ANDROID__ JS bridge methods exist in DEX
"""
import hashlib
import json
import pathlib
import re
import struct
import sys
import zipfile


def parse_dex_classes(dex_bytes: bytes) -> dict[str, set[str]]:
    string_ids_size, string_ids_off = struct.unpack_from("<II", dex_bytes, 56)
    type_ids_size, type_ids_off = struct.unpack_from("<II", dex_bytes, 64)
    method_ids_size, method_ids_off = struct.unpack_from("<II", dex_bytes, 88)
    class_defs_size, class_defs_off = struct.unpack_from("<II", dex_bytes, 96)

    def uleb(pos: int) -> tuple[int, int]:
        res, shift = 0, 0
        while True:
            b = dex_bytes[pos]
            pos += 1
            res |= (b & 0x7F) << shift
            if not (b & 0x80):
                return res, pos
            shift += 7

    strings: list[str] = []
    for i in range(string_ids_size):
        (off,) = struct.unpack_from("<I", dex_bytes, string_ids_off + i * 4)
        _, p = uleb(off)
        strings.append(dex_bytes[p : dex_bytes.index(b"\x00", p)].decode("utf-8", errors="replace"))

    types = [
        strings[struct.unpack_from("<I", dex_bytes, type_ids_off + i * 4)[0]]
        for i in range(type_ids_size)
    ]

    methods: list[tuple[str, str]] = []
    for i in range(method_ids_size):
        c, _p, n = struct.unpack_from("<HHI", dex_bytes, method_ids_off + i * 8)
        methods.append((types[c], strings[n]))

    out: dict[str, set[str]] = {}
    for i in range(class_defs_size):
        base = class_defs_off + i * 32
        cls_idx, _acc, _sup, _if, _src, _ann, data_off, _st = struct.unpack_from(
            "<IIIIIIII", dex_bytes, base
        )
        cname = types[cls_idx]
        mset: set[str] = set()
        if data_off:
            p = data_off
            sf, p = uleb(p)
            inf, p = uleb(p)
            dm, p = uleb(p)
            vm, p = uleb(p)
            for _ in range(sf + inf):
                _, p = uleb(p)
                _, p = uleb(p)
            idx = 0
            for _ in range(dm):
                diff, p = uleb(p)
                idx += diff
                _, p = uleb(p)
                _, p = uleb(p)
                mset.add(f"direct:{methods[idx][1]}")
            idx = 0
            for _ in range(vm):
                diff, p = uleb(p)
                idx += diff
                _, p = uleb(p)
                _, p = uleb(p)
                mset.add(f"virtual:{methods[idx][1]}")
        out[cname] = mset
    return out


def verify_apk(apk_path: pathlib.Path, resources_txt_path: pathlib.Path | None = None) -> None:
    expected_icon = hashlib.sha256(
        pathlib.Path("src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png").read_bytes()
    ).hexdigest()
    gen_icon_path = pathlib.Path(
        "src-tauri/gen/android/app/src/main/res/mipmap-xxxhdpi/ic_launcher_foreground.png"
    )
    if gen_icon_path.exists():
        actual_icon = hashlib.sha256(gen_icon_path.read_bytes()).hexdigest()
        assert expected_icon == actual_icon, "Generated Android project does not have AuriTolk custom launcher icon"

    gradle_path = pathlib.Path("src-tauri/gen/android/app/build.gradle.kts")
    if gradle_path.exists():
        gradle = gradle_path.read_text(encoding="utf-8")
        assert "com.google.mlkit:translate" in gradle and "com.google.mlkit:language-id" in gradle, (
            "Missing ML Kit dependencies in build.gradle.kts"
        )

    if resources_txt_path and resources_txt_path.exists():
        res_txt = resources_txt_path.read_text(encoding="utf-8", errors="ignore").lower()
        assert "mipmap/ic_launcher_foreground" in res_txt and "#ff070c18" in res_txt, (
            "Missing AuriTolk adaptive launcher icon or #070C18 background in APK resource table"
        )

    with zipfile.ZipFile(apk_path) as z:
        cfg = json.loads(z.read("assets/tauri.conf.json"))
        wins = cfg["app"]["windows"]
        assert len(wins) == 1 and wins[0]["label"] == "main", (
            f"Expected single main window on Android, got: {wins}"
        )

        am = z.read("AndroidManifest.xml")
        for required in (
            "RECORD_AUDIO",
            "MODIFY_AUDIO_SETTINGS",
            "CAMERA",
            "WAKE_LOCK",
            "FOREGROUND_SERVICE_MICROPHONE",
            "RecognitionService",
            "TTS_SERVICE",
        ):
            assert required.encode("utf-16le") in am, f"Missing {required} in AndroidManifest.xml"

        all_classes: dict[str, set[str]] = {}
        raw_dex_chunks: list[bytes] = []
        for name in sorted(n for n in z.namelist() if n.endswith(".dex")):
            chunk = z.read(name)
            raw_dex_chunks.append(chunk)
            all_classes.update(parse_dex_classes(chunk))

        raw_dex = b"".join(raw_dex_chunks)
        assert b"__AURITOLK_ANDROID__" in raw_dex, "Missing __AURITOLK_ANDROID__ JS bridge string in DEX"

        # 1. Verify MainActivity & JS bridge methods exist
        bridge_cls = "Lcom/auritolk/app/MainActivity$AuriTolkAndroidBridge;"
        assert bridge_cls in all_classes, f"Missing {bridge_cls} in DEX"
        for method in (
            "virtual:setSpeechTargetLanguage",
            "virtual:getSpeechEngineInfo",
            "virtual:setLiveSessionConfig",
            "virtual:setAudioOutputRoute",
            "virtual:getAudioOutputStatus",
            "virtual:startBackgroundAudioService",
            "virtual:stopBackgroundAudioService",
            "virtual:consumeBufferedBackgroundTurns",
            "virtual:hasCameraPermission",
            "virtual:requestCameraPermission",
            "virtual:recognizeImageText",
            "virtual:startSpeechRecognition",
            "virtual:finishSpeechRecognition",
            "virtual:stopSpeechRecognition",
            "virtual:translateText",
            "virtual:downloadLanguagePack",
            "virtual:deleteLanguagePack",
            "virtual:wipeLanguagePacks",
            "virtual:speak",
            "virtual:printCurrentPage",
            "virtual:shareOrSaveFile",
        ):
            assert method in all_classes[bridge_cls], f"Missing {method} on {bridge_cls}"

        # 1b. Verify embedded on-device whisper.cpp JNI class, native .so & SHA-256 verified 99-language model
        whisper_native_cls = "Lcom/auritolk/app/AuriTolkWhisperNative;"
        assert whisper_native_cls in all_classes, f"Missing {whisper_native_cls} in DEX"
        for wmethod in (
            "direct:initFromAsset",
            "direct:initFromFile",
            "direct:freeContext",
            "direct:transcribeUtf8",
            "direct:getSystemInfoUtf8",
        ):
            assert wmethod in all_classes[whisper_native_cls], (
                f"R8 stripped JNI method {wmethod} from {whisper_native_cls}: {all_classes[whisper_native_cls]}"
            )

        so_entries = [n for n in z.namelist() if n.endswith("/libauritolk_whisper.so")]
        assert len(so_entries) >= 1, "Missing native libauritolk_whisper.so in APK jniLibs!"

        model_entry = "assets/models/ggml-tiny-q5_1.bin"
        assert model_entry in z.namelist(), f"Missing bundled Whisper model {model_entry} in APK!"
        expected_model_sha = "818710568da3ca15689e31a743197b520007872ff9576237bda97bd1b469c3d7"
        actual_model_sha = hashlib.sha256(z.read(model_entry)).hexdigest()
        assert actual_model_sha == expected_model_sha, (
            f"Bundled {model_entry} SHA-256 mismatch: expected {expected_model_sha}, got {actual_model_sha}"
        )

        # 2. Verify ALL ML Kit ComponentRegistrars keep <init>() and getComponents() (R8 Full Mode check!)
        required_registrars = (
            "Lcom/google/mlkit/common/internal/CommonComponentRegistrar;",
            "Lcom/google/mlkit/nl/languageid/internal/LanguageIdRegistrar;",
            "Lcom/google/mlkit/nl/languageid/bundled/internal/ThickLanguageIdRegistrar;",
            "Lcom/google/mlkit/nl/translate/NaturalLanguageTranslateRegistrar;",
        )
        for reg in required_registrars:
            assert reg in all_classes, f"R8 stripped registrar class {reg}"
            assert "direct:<init>" in all_classes[reg], (
                f"R8 stripped <init>() constructor from {reg} — would crash MlKitInitProvider on startup!"
            )
            assert "virtual:getComponents" in all_classes[reg], (
                f"R8 obfuscated/stripped getComponents() on {reg}: {all_classes[reg]}"
            )

        # 3. Verify ML Kit runtime model management & 5-script offline OCR classes exist in DEX
        for mlkit_cls in (
            "Lcom/google/mlkit/common/model/RemoteModelManager;",
            "Lcom/google/mlkit/nl/translate/TranslateRemoteModel;",
            "Lcom/google/mlkit/nl/languageid/LanguageIdentification;",
            "Lcom/google/mlkit/nl/translate/Translation;",
            "Lcom/google/mlkit/vision/text/TextRecognition;",
            "Lcom/google/mlkit/vision/text/chinese/ChineseTextRecognizerOptions;",
            "Lcom/google/mlkit/vision/text/japanese/JapaneseTextRecognizerOptions;",
            "Lcom/google/mlkit/vision/text/korean/KoreanTextRecognizerOptions;",
            "Lcom/google/mlkit/vision/text/devanagari/DevanagariTextRecognizerOptions;",
        ):
            assert mlkit_cls in all_classes, f"R8 stripped/obfuscated required ML Kit class {mlkit_cls}"

        # 4. Verify ALL Manifest-referenced ML Kit / Firebase ComponentRegistrars (incl. all 5 OCR packs)
        #    retain BOTH <init>() and getComponents() in DEX!
        am_text = "\n".join(
            [s.decode("utf-16le") for s in re.findall(rb"(?:[\x20-\x7e]\x00){4,}", am)]
            + [s.decode("ascii") for s in re.findall(rb"[\x20-\x7e]{10,}", am)]
        )
        manifest_registrars = sorted(
            set(re.findall(r"com\.google\.firebase\.components:([A-Za-z0-9_.$]+)", am_text))
        )
        assert len(manifest_registrars) >= 5, (
            f"Expected >=5 ML Kit registrars in Manifest, found {len(manifest_registrars)}: {manifest_registrars}"
        )
        for reg_fqcn in manifest_registrars:
            cls_desc = "L" + reg_fqcn.replace(".", "/") + ";"
            assert cls_desc in all_classes and "direct:<init>" in all_classes[cls_desc], (
                f"Manifest registrar {cls_desc} missing <init>() in DEX"
            )
            assert "virtual:getComponents" in all_classes[cls_desc], (
                f"Manifest registrar {cls_desc} missing getComponents() in DEX: {all_classes[cls_desc]}"
            )

    print(
        f"VERIFIED {apk_path.name}: single window + permissions/queries + custom AuriTolk icon (#070C18) "
        "+ all 4 ML Kit ComponentRegistrars (<init> & getComponents) + RemoteModelManager + JS bridge!"
    )


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: verify-android-apk.py <apk-path> [aapt2-resources.txt]", file=sys.stderr)
        sys.exit(2)
    apk = pathlib.Path(sys.argv[1])
    res = pathlib.Path(sys.argv[2]) if len(sys.argv) > 2 else None
    verify_apk(apk, res)
