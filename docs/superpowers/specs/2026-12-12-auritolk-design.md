# AuriTolk — Consolidated Architecture & Design Specification

- **App Name:** **AuriTolk** *(Private Offline Voice Interpreter, Meeting Translator & Summarizer)*
- **Bundle Identifier:** `com.auritolk.app`
- **Date:** 2026-12-12
- **Status:** Ready for Final Spec Review (Pre-Implementation)
- **Local Codebase Path:** `/Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk/`
- **Target Cost:** `$0` (Zero paid cloud APIs, zero paid hosting, zero `$99/yr` Apple Developer requirement)
- **Target Platforms:** Windows Laptop (`.msi`/`.exe`), MacBook (`.dmg`), Android (`.apk`), iPhone (Offline-Capable PWA via "Add to Home Screen")
- **Execution Model:** 100% Offline / On-Device AI (with optional Zero-Internet Encrypted Local Wi-Fi Bridge)

---

## 1. Master Feature Scope

### 1.1 Real-Time Meeting Studio (Transcribe, Translate & Summarize)
- **Auto-Detect Multilingual Transcription (50–99 Languages):** Real-time streaming captions with per-utterance automatic language detection (handles mid-meeting language switching).
- **Real-Time Side-by-Side Translation:** Translates incoming speech into the user's chosen target language across 50+ languages (*Side-by-Side*, *Stacked*, or *Translated-Only* views).
- **Earbuds, Wired Earphones & Device Speaker Support:**
  - **Desktop Earbuds / Wired Mode:** Simultaneous dual-channel capture — **Channel A (`You` — Microphone)** and **Channel B (`Meeting` — System Audio Loopback)** via Windows `WASAPI Loopback` and macOS 14.2+ `CoreAudio Process Tap` / `ScreenCaptureKit` (no third-party virtual audio cables required).
  - **Device Speaker Mode (All 4 Platforms):** Echo-safe single-microphone capture for speakerphone or in-person meetings.
  - **Android Background Capture:** Kotlin Foreground Service keeps capturing reliably when the phone screen locks, plus optional `AudioPlaybackCapture` where apps permit.
- **Live Bookmarks / Highlights:** 1-tap timestamped "Pin Moment" button during live sessions.
- **Live Rolling & Post-Meeting Summarization:**
  - Auto-updating live summary drawer every ~60–90 seconds while the meeting runs.
  - Structured post-meeting notes: *Executive Overview*, *Key Discussion Points*, *Decisions Made*, *Action Items*, and *Open Follow-Ups*.
  - Selectable summary styles (*Executive Brief*, *Detailed Notes*, *Action Items*) generated directly in the user's preferred target language.

### 1.2 Live Voice-to-Voice Interpreter Mode (Public Interaction & Earbud Dubbing)
- **Two-Way Public Face-to-Face Audio Translation:** Automatically detects spoken language -> translates -> speaks the translated audio aloud in the selected target language completely offline.
- **Split-Screen 180° Flippable Interface:** Top half flips upside-down for the person across the table so both speakers read large live captions while hearing spoken audio.
- **Automatic Anti-Echo Feedback Gate:** Mutes microphone capture (with a 200 ms tail buffer) while translated TTS plays out of the device speaker so AuriTolk never captures its own output or enters an echo loop.
- **Optional Live Earbud Voice Dubbing:** Toggle inside Live Meeting Studio to speak translated captions straight into earbuds at adjustable `1.0x–1.5x` speed.
- **Dual-Layer 100% Offline TTS (`$0`):**
  - *Layer 1 (Default, 0 MB Download):* Native OS offline neural voices (`AVSpeechSynthesizer` on macOS, WinRT Speech on Windows, `android.speech.tts.TextToSpeech` on Android, `window.speechSynthesis` offline Apple voices on iPhone PWA) covering 40–60+ languages with `<50 ms` start latency.
  - *Layer 2 (Optional Model Manager Packs):* Downloadable lightweight **Piper / Kokoro ONNX** neural offline voices (~20–80 MB per language, SHA-256 verified, cleanly deletable).
- **Expected Offline Latency:** Phrase-by-phrase via VAD pause detection — ~1.0–2.5 s on laptops and ~1.5–3.5 s on mobile devices.

### 1.3 Cross-Platform Handy Widgets
- **Android (`.apk`):** Native Kotlin **`4x1` / `2x2` Home Screen Widget** (*Start Live Meeting*, *Voice Interpreter*, *Pair Laptop QR*, *Latest Summary*) + neutral Lock-Screen Notification Controls (*Pause / Pin / Stop*).
- **macOS (`.dmg`) & Windows (`.exe`/`.msi`):** **Menu Bar / System Tray Quick Widget** + **Draggable Always-on-Top Floating Live Subtitles Bar** (invisible to screen-sharers) + **Global Hotkey (`Cmd+Shift+M` / `Ctrl+Shift+M`)**.
- **iPhone (`$0` Offline PWA):** PWA Quick-Action Deep Links (`/?quick=meeting`, `/?quick=interpreter`, `/?quick=bridge`, `/?quick=latest`) + built-in **1-Tap iOS Shortcut Setup** for `2x2` / `4x2` Home Screen, Lock Screen, and iPhone Action Button widgets.

### 1.4 Encrypted Local Wi-Fi Bridge (Phone <-> Laptop, Zero Internet)
- Works over local Wi-Fi or a phone hotspot with zero internet connectivity.
- **Two Modes:** *Companion Viewer* (laptop captures earbud audio and runs heavy AI while phone displays live translated captions/summaries) and *Mobile Mic Offload* (phone streams mic audio to laptop for faster local inference).

### 1.5 Zero-Trust Anti-Snooping Privacy, Clean Deletion & Universal Sharing
- Blocks unwanted apps from reading app activity (anti-screen-capture, concealed clipboard, neutral notifications, optional Biometric/PIN lock) and files (OS sandboxing, anti-indexing, per-meeting AES-256-GCM encryption).
- Zero-leftover clean deletion per meeting, per AI model, or full **1-Click "Wipe Everything (Verified 0 B)"**.
- Universal non-breaking Unicode export/share (`.pdf`, `.docx`, `.md`, `.txt`, `.csv` with UTF-8 BOM, `.srt`/`.vtt`, optional `.wav`/`.m4a`, 1-Click Copy Rich Summary).

### 1.6 Onboarding Wizard, 100% Offline Tutorials & Developer Guides
- Interactive 4-step First-Run Setup Wizard with a 10-second live Mic + Earbud audio test.
- Built-in device-aware 100% Offline Help & Tutorials Center inside AuriTolk.
- Maintainer guides in `docs/guides/` covering local dev, packaging, cross-device updates, adding models, and `$0` unsigned installer trust steps.

---

## 2. System Architecture & Monorepo Layout

### 2.1 Chosen Architecture: Tauri v2 Unified Web-Core + Rust Native Engine
One **React + TypeScript + Vite + PWA** core powers all 4 targets behind a unified **Platform Adapter Layer** (`AudioAdapter`, `InferenceAdapter`, `TtsAdapter`, `VaultAdapter`, `ShareAdapter`, `BridgeAdapter`, `PrivacyAdapter`, `UpdaterAdapter`).

```mermaid
flowchart TB
    subgraph UI["AuriTolk Shared Frontend Core (React + TypeScript + Vite + PWA)"]
        Screens["Live Meeting | Voice Interpreter | History | Bridge | Models & Storage | Offline Guides"]
        WidgetsUI["Floating Subtitles Route | Tray Pop-out | PWA Deep-Link Router"]
        Adapters["Unified Platform Adapter Layer"]
    end

    subgraph Desktop["Windows (.exe/.msi) & macOS (.dmg) — Tauri v2 Rust Core"]
        D_Audio["Dual Capture: WASAPI / CoreAudio Process Tap + Mic (RAM Ring Buffer)"]
        D_AI["Native Rust: Silero VAD + whisper.cpp + llama.cpp + Piper/OS TTS"]
        D_Sec["Anti-Capture (WDA/NSWindow) + AES-256-GCM Vault + Keychain/DPAPI"]
        D_Bridge["Ephemeral X25519 + AES-256-GCM LAN WebSocket Bridge"]
    end

    subgraph Mobile["Android (.apk) & iPhone (Offline PWA)"]
        M_Audio["Android Kotlin Foreground Service / iPhone AudioWorklet + WakeLock"]
        M_AI["Web Worker: Silero VAD + Transformers.js ONNX (WebGPU/WASM + OPFS) + OS/ONNX TTS"]
        M_Sec["FLAG_SECURE + Keystore (Android) / OPFS + Blur Curtain (iOS PWA)"]
        M_Bridge["Encrypted LAN WebSocket Client (QR Scanner)"]
    end

    UI --> Adapters
    Adapters -->|Tauri IPC| Desktop
    Adapters -->|Tauri Android / Web APIs| Mobile
    M_Bridge <-->|E2E Encrypted LAN| D_Bridge
```

### 2.2 Repository Structure (`/Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk/`)
```text
AuriTolk/ (App: AuriTolk | Bundle ID: com.auritolk.app)
├── src/                        # Shared React + TypeScript UI (All 4 platforms)
│   ├── adapters/               # Adapter interfaces + desktop-tauri/, android-tauri/, web-pwa/ impls
│   ├── features/
│   │   ├── meeting/            # Live Meeting Studio, dual-channel captions, highlights, rolling summary
│   │   ├── interpreter/        # Two-way Voice-to-Voice Interpreter, 180-deg flip UI, anti-echo gate
│   │   ├── history/            # Decrypted-in-RAM search, detail view, universal export/share
│   │   ├── bridge/             # QR generator/scanner, 6-digit SAS verification, LAN client state
│   │   ├── models/             # Hardware-tier recommender, SHA-256 verified model & TTS downloader
│   │   ├── privacy/            # Storage Inspector, 0 B Wipe Everything, App Lock, Anti-Capture toggles
│   │   └── guides/             # 4-step First-Run Wizard & 100% Offline OS-aware Help Center
│   ├── workers/                # Dedicated Web Workers for Mobile/PWA VAD, STT, LLM & TTS
│   ├── pwa/                    # Service Worker (offline app shell + silent updates) & manifest.json
│   └── widgets/                # Floating Subtitle Bar & Tray Pop-out lightweight routes
├── src-tauri/                  # Rust Native Backend (Windows, macOS, Android)
│   ├── src/audio/              # WASAPI loopback, CoreAudio tap, cpal mic, rubato 16kHz resampler
│   ├── src/ai/                 # whisper-rs, llama.cpp / ONNX runner, Silero VAD, SHA-256 verifier
│   ├── src/tts/                # Native OS TTS bridge + Piper/Kokoro ONNX synthesizer
│   ├── src/vault/              # Per-meeting AES-256-GCM files, Keychain/DPAPI, zeroize wipe
│   ├── src/privacy/            # WDA_EXCLUDEFROMCAPTURE, NSWindow sharingType, concealed clipboard
│   ├── src/bridge/             # axum/tokio-tungstenite LAN server with X25519 + AES-256-GCM
│   ├── src/export/             # Atomic fsync PDF, DOCX, MD, TXT, CSV (UTF-8 BOM), SRT exporters
│   └── gen/android/            # Kotlin Foreground Audio Service, FLAG_SECURE, Home Screen AppWidget, Self-Updater
├── .github/workflows/          # $0 CI/CD for .dmg, .msi/.exe, .apk, signed latest.json & iPhone PWA
└── docs/
    ├── superpowers/specs/      # This consolidated design specification
    └── guides/                 # Developer setup, packaging, updates, model catalog & install trust guides
```

---

## 3. Offline Audio & AI Inference Pipeline

### 3.1 Real-Time Pipeline Flow
```text
[16 kHz Mono f32 PCM in RAM]
   -> [Silero VAD v5 (~2 MB ONNX) slices 1.5–5s utterances; drops silence]
   -> [Multilingual STT (Whisper, 99 languages, Auto-Detect)] -> Live Original Caption
        ├─ English Fast-Path: if Target == English, Whisper task=translate (~2x faster)
        └─ Any-to-Any Path: Quantized Multilingual LLM (or optional NLLB-200 ONNX) -> Live Translation
             ├─ If Voice Interpreter or Earbud Dubbing ON -> [Anti-Echo Mic Gate] -> [Offline TTS Audio Out]
             └─ Every ~60–90s & on Stop -> [Rolling / Structured Post-Meeting Summary]
```

### 3.2 Device-Tiered Offline Model Packs (Downloaded Once, Stored Out of Git)
Models are never committed to Git or bundled inside installers. The Model Manager detects device hardware and recommends a verified pack stored in the local app vault (`~/Library/Application Support/com.auritolk.app/models/`, `%APPDATA%\com.auritolk.app\models\`, Android internal `filesDir/models/`, or Safari PWA `OPFS`):

| Hardware Tier | STT (50–99 Langs) | Translation & Summarization | Offline TTS | Disk / Live RAM |
| :--- | :--- | :--- | :--- | :--- |
| **Desktop Balanced (Default)** | `whisper-large-v3-turbo` (`Q5_0`) | `Qwen2.5-3B-Instruct` (`Q4_K_M`) *(+ optional `NLLB-200` pack for rare languages)* | Native OS Offline Voices *(+ optional Piper/Kokoro ONNX)* | ~2.5 GB Disk / ~3.0 GB RAM |
| **Desktop Lite (Older PC/Mac)** | `whisper-small` (`Q5_1`) | `Qwen2.5-1.5B-Instruct` (`Q4_K_M`) | Native OS Offline Voices | ~1.4 GB Disk / ~1.8 GB RAM |
| **Android & iPhone PWA (Standalone)** | `whisper-base` or `whisper-tiny` (ONNX q4/q8) | `Qwen2.5-0.5B-Instruct` (q4) + **Smart Worker Swap** (pauses STT briefly during deep post-meeting summary so iOS Safari stays safely inside memory limits) | Native OS Offline Voices *(+ optional lightweight Piper ONNX)* | ~450–650 MB Disk / <900 MB RAM |

---

## 4. Zero-Trust Security, Anti-Snooping Isolation & Clean Deletion

### 4.1 Protecting Live App Activity from Other Unwanted Apps
| Attack / Snoop Surface | Windows (`.exe`/`.msi`) | macOS (`.dmg`) | Android (`.apk`) | iPhone (Offline PWA) |
| :--- | :--- | :--- | :--- | :--- |
| **Screen Recording / Screen Share / Snooping Capture** | `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` | `NSWindow.sharingType = .none` | `WindowManager.LayoutParams.FLAG_SECURE` (also blanks Recent Apps card) | Instant privacy blur overlay on `visibilitychange` |
| **Clipboard Monitors / Sniffers** | `ExcludeClipboardContentFromMonitorProcessing` + optional 60s auto-clear | `org.nspasteboard.ConcealedType` / `TransientType` + optional 60s auto-clear | `ClipDescription.EXTRA_IS_SENSITIVE` + optional 60s auto-clear | Optional 60s clipboard overwrite/clear prompt |
| **OS Notification / Window Title Trackers** | Neutral window title (*"AuriTolk — Active"*) | Neutral window title | Neutral lock-screen notification text (prevents `NotificationListenerService` snooping) | Neutral page title |
| **Physical Walk-Up / Scripted Access** | Optional Windows Hello / PIN App Lock | Optional Touch ID / PIN App Lock | Optional BiometricPrompt / PIN App Lock | Optional PIN / WebAuthn App Lock |

### 4.2 Protecting App Files & Zero-Leftover Vault
- **Strict OS File Isolation & Anti-Indexing:**
  - **macOS:** Owner-only permissions (`0700`/`0600`), `.metadata_never_index` (blocks Spotlight), `NSURLIsExcludedFromBackupKey` (blocks Time Machine / iCloud backup).
  - **Windows:** Owner-only NTFS ACLs + `FILE_ATTRIBUTE_NOT_CONTENT_INDEXED` (blocks Windows Search).
  - **Android:** Private internal `context.filesDir` (never external `/sdcard`) + `android:allowBackup="false"`.
  - **iPhone PWA:** Origin-isolated Safari `OPFS` + `IndexedDB`.
- **Per-Meeting Encrypted Vault (`meetings/<uuid>.vault`):**
  - Each meeting is stored as an independent `AES-256-GCM` encrypted file with a unique per-meeting key wrapped by the OS Master Key (**macOS Keychain**, **Windows DPAPI / Credential Locker**, **Android Keystore**, or **WebCrypto**).
  - **RAM-Only Live Audio & Incognito Mode:** Live audio stays strictly in RAM and is zeroed (`zeroize`) immediately after processing — zero `/tmp` audio files. Incognito Mode keeps the entire session in RAM and wipes on close.
  - **Zero Transcript Logging:** Diagnostic logs never record speech text, translations, or summaries.
- **Granular Verified Clean Deletion (Storage Inspector):**
  1. **Delete Single Meeting / Date Range:** Immediately unlinks the exact `.vault` file and purges its index entry — zero SQLite `-wal`/unallocated page remnants.
  2. **Delete Individual AI / Voice Models:** Exact per-model size display with 1-click deletion.
  3. **1-Click "Wipe Everything (Pre-Uninstall Clean)":** Destroys the Master Key (instant cryptographic erasure), recursively removes `meetings/`, `models/`, `settings/`, `logs/`, clears WebView `OPFS`/`IndexedDB`/`CacheStorage`, and verifies **`0 B remaining`**. Windows `.msi`/NSIS uninstaller includes an optional checkbox to purge `%APPDATA%\com.auritolk.app` automatically; macOS built-in guide instructs running "Wipe Everything" prior to dragging `AuriTolk.app` to Trash.
- **Supply-Chain & Runtime Hardening:** Strict Content Security Policy (CSP), zero `dangerouslySetInnerHTML`, zero third-party analytics/telemetry, safe tensor-only AI formats (`GGUF`/`ONNX`/`Safetensors`, never `pickle`), HTTPS + hardcoded SHA-256 verification on all model downloads, and automated `cargo audit` + `npm audit` in CI.

*(Security boundary note: These defenses defeat normal apps, snooping tools, screen capture, backups, and offline filesystem inspection; no user-space software can defend against a compromised OS kernel/rootkit installed with administrator privileges.)*

### 4.3 Encrypted Local Wi-Fi Bridge Security
- **OFF by default.** Starts an ephemeral LAN WebSocket server (`axum`/`tokio-tungstenite`) only when toggled on.
- **Pairing Protocol:** Laptop generates a **60-second ephemeral `X25519` keypair + one-time session token** encoded in a QR code -> phone scans over local Wi-Fi/hotspot -> both derive a shared session key -> laptop displays a **6-digit SAS verification code + manual "Approve Device" prompt**.
- **Transport:** All audio chunks, captions, and summaries are encrypted end-to-end with **`AES-256-GCM`** inside the tunnel; toggling off or closing the session destroys sockets and zeroes keys in RAM.

---

## 5. Universal Non-Breaking File Sharing & Export

Internal `.vault` encryption never breaks external files. On **Export** or **Share**, the selected session decrypts in RAM and serializes cleanly with full **UTF-8 / Unicode support across 50+ scripts**:
- **`.pdf` & `.docx`:** Formatted Executive Summary, Action Items, and Bilingual Transcript (embedded/standard Unicode font handling so Mandarin, Tamil, Japanese, Arabic, Bahasa, Cyrillic, etc. never break).
- **`.md` & `.txt`:** Clean Markdown/text for Notion, Obsidian, Confluence, Jira, Apple Notes, and Email.
- **`.csv` (UTF-8 with BOM):** Speaker, Timestamp, Original, Translated — includes UTF-8 BOM so Microsoft Excel on Windows displays non-Latin scripts cleanly.
- **`.srt` / `.vtt`:** Standard timestamped subtitles.
- **Optional `.wav` / `.m4a`:** Only available if the user explicitly enabled "Save Audio".
- **1-Click Copy Rich Summary:** Copies formatted text to clipboard (zero disk files created, concealed clipboard flag applied).
- **Safe Delivery:** Native OS Share Sheets on iPhone/Android (ephemeral share buffer auto-purged immediately after completion) and atomic write-and-flush (`fsync`) "Save As" on Windows/macOS.

---

## 6. Onboarding, Offline Help Center & `$0` Cross-Device Update Pipeline

### 6.1 Interactive First-Run Setup Wizard & Offline Help Center
1. **Language & Privacy Preset:** Native language, default target language, Anti-Capture Shield, optional Biometric/PIN Lock.
2. **OS-Specific Permission Walkthrough:** Tailored for macOS (Mic + System Audio), Windows (WASAPI + Mic), Android (Mic + Foreground Service), and iPhone Safari (guided *Share -> Add to Home Screen* + optional *iOS Shortcut Widget* setup).
3. **1-Click Model Pack Setup:** Auto-recommended tier + SHA-256 verified download (skippable if using LAN Bridge).
4. **10-Second Live Mic & Earbud Test:** Plays a local test chime and checks live Mic + System Audio bars before the user's first meeting or public conversation.
5. **100% Offline Help Center (`?`):** Device-aware tutorials for earbuds/speakers, Voice-to-Voice Interpreter, widgets, LAN QR bridge, clean uninstall/wipe, and `$0` unsigned installer trust steps (*macOS Privacy & Security* / *Windows SmartScreen*).

### 6.2 How Installed AuriTolk Apps Update Across All 4 Devices (`$0`)
Update checks **never** run during active meetings — only on manual *"Check for Updates"* or an optional idle startup check fetching a tiny static `latest.json` from **GitHub Releases**:

| Platform | Update Mechanism | Data & Security Guarantees |
| :--- | :--- | :--- |
| **macOS & Windows** | **1-Click In-App Auto-Updater (Tauri v2 Updater)** downloads, verifies, swaps binary atomically, and restarts in ~5 s. | **Ed25519 (`minisign`) cryptographic signature check** against public key compiled into AuriTolk. Downloaded `models/` and `.vault` sessions stay untouched. |
| **Android (`.apk`)** | **1-Tap In-App Self-Updater** fetches signed `.apk`, verifies **SHA-256 + persistent release keystore**, and triggers native Android in-place update sheet. | Upgrades in place without losing vault, models, or Home Screen widgets; temp `.apk` auto-deleted immediately after install. |
| **iPhone (`$0` PWA)** | **Silent Service Worker Background Update** -> displays *"Update ready — Tap to Reload"*. | 1-second update with zero reinstalling; OPFS cached models and IndexedDB vault remain intact. |
| **Air-Gapped Offline Devices** | Manual USB install of `.dmg` / `.msi` / `.apk` from GitHub Releases. | Upgrades in place cleanly with deterministic `schemaVersion` forward data migrations. |

### 6.3 Single-Push `$0` CI/CD Release & Developer Docs
- **Release Trigger:** Bump version -> push Git tag (`vX.Y.Z`) -> `.github/workflows/release.yml` builds & signs `AuriTolk.dmg`, `AuriTolk.msi`/`.exe`, `AuriTolk.apk`, and `latest.json` to **GitHub Releases** + deploys the iPhone PWA to **GitHub Pages** (public repo, `$0`) or **Cloudflare Pages** (private repo, `$0`).
- **Maintainer Guides (`docs/guides/`):**
  - `01-local-dev-setup.md`
  - `02-packaging-and-releases.md`
  - `03-updating-and-bugfixes.md`
  - `04-adding-models-and-features.md`
  - `05-user-install-trust-guide.md`

---

## 7. Phased Delivery Plan (High-Level)
1. **Phase 1 — Foundation, Vault, Universal Exporters & Guides:** Tauri v2 + React/TS + PWA scaffold for **AuriTolk** (`com.auritolk.app`), Adapter interfaces, per-meeting AES-256-GCM vault + verified `0 B` Wipe Everything, non-breaking exporters (`PDF`, `DOCX`, `MD`, `TXT`, `CSV` UTF-8 BOM, `SRT`), First-Run Wizard, Offline Help Center, and `docs/guides/`.
2. **Phase 2 — Desktop Dual Audio, Offline AI, Voice-to-Voice Interpreter & Desktop Widgets:** Rust dual Mic + `WASAPI` / `CoreAudio Process Tap`, `Silero VAD` + `whisper.cpp` + `llama.cpp` pipeline, Live Voice-to-Voice Interpreter + Anti-Echo Gate + Offline TTS, Menu Bar/Tray Widget, Floating Anti-Capture Caption Bar, and Desktop Anti-Snooping flags.
3. **Phase 3 — Encrypted LAN QR Bridge, Mobile/PWA Engine & Android/iPhone Widgets:** Ephemeral `X25519` + `AES-256-GCM` LAN WebSocket Bridge, Web Worker WebGPU/WASM + OPFS AI runtime for Android & iPhone PWA, Android Kotlin Foreground Service + `FLAG_SECURE` + `4x1`/`2x2` Home Screen Widget + `.apk` Self-Updater, and iPhone PWA Deep Links + iOS Shortcut Widget Setup.
4. **Phase 4 — `$0` CI/CD Packaging, Ed25519 Signed Auto-Updater & Verification:** Automated GitHub Actions release workflows, Ed25519 update signing verification, `cargo audit` / `npm audit`, and cross-platform end-to-end tests.
