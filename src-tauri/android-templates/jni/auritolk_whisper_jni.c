#include <jni.h>
#include <android/asset_manager.h>
#include <android/asset_manager_jni.h>
#include <android/log.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "whisper.h"

#define TAG "AuriTolkWhisperJNI"
#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, TAG, __VA_ARGS__)
#define LOGW(...) __android_log_print(ANDROID_LOG_WARN, TAG, __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, TAG, __VA_ARGS__)

static size_t auritolk_asset_read(void *ctx, void *output, size_t read_size) {
    if (!ctx || !output || read_size == 0) {
        return 0;
    }
    int n = AAsset_read((AAsset *) ctx, output, read_size);
    return n > 0 ? (size_t) n : 0;
}

static bool auritolk_asset_eof(void *ctx) {
    if (!ctx) {
        return true;
    }
    return AAsset_getRemainingLength64((AAsset *) ctx) <= 0;
}

static void auritolk_asset_close(void *ctx) {
    if (ctx) {
        AAsset_close((AAsset *) ctx);
    }
}

static jbyteArray bytes_from_cstr(JNIEnv *env, const char *str) {
    if (!str) {
        str = "";
    }
    jsize len = (jsize) strlen(str);
    jbyteArray arr = (*env)->NewByteArray(env, len);
    if (!arr) {
        return NULL;
    }
    if (len > 0) {
        (*env)->SetByteArrayRegion(env, arr, 0, len, (const jbyte *) str);
    }
    return arr;
}

JNIEXPORT jlong JNICALL
Java_com_auritolk_app_AuriTolkWhisperNative_initFromAsset(
        JNIEnv *env, jclass clazz, jobject assetManager, jstring assetPathStr) {
    (void) clazz;
    if (!assetManager || !assetPathStr) {
        LOGE("initFromAsset called with null assetManager or path");
        return 0;
    }

    const char *assetPath = (*env)->GetStringUTFChars(env, assetPathStr, NULL);
    if (!assetPath) {
        return 0;
    }

    AAssetManager *mgr = AAssetManager_fromJava(env, assetManager);
    if (!mgr) {
        LOGE("AAssetManager_fromJava returned null");
        (*env)->ReleaseStringUTFChars(env, assetPathStr, assetPath);
        return 0;
    }

    AAsset *asset = AAssetManager_open(mgr, assetPath, AASSET_MODE_STREAMING);
    if (!asset) {
        LOGE("Failed to open Whisper model asset: %s", assetPath);
        (*env)->ReleaseStringUTFChars(env, assetPathStr, assetPath);
        return 0;
    }

    LOGI("Initializing whisper.cpp context from asset: %s", assetPath);
    struct whisper_model_loader loader;
    loader.context = asset;
    loader.read = &auritolk_asset_read;
    loader.eof = &auritolk_asset_eof;
    loader.close = &auritolk_asset_close;

    struct whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = false;
    cparams.flash_attn = false;

    struct whisper_context *ctx = whisper_init_with_params(&loader, cparams);
    (*env)->ReleaseStringUTFChars(env, assetPathStr, assetPath);

    if (!ctx) {
        LOGE("whisper_init_with_params returned null");
        return 0;
    }
    LOGI("whisper.cpp initialized cleanly (ptr=%p)", (void *) ctx);
    return (jlong) (intptr_t) ctx;
}

JNIEXPORT jlong JNICALL
Java_com_auritolk_app_AuriTolkWhisperNative_initFromFile(
        JNIEnv *env, jclass clazz, jstring modelPathStr) {
    (void) clazz;
    if (!modelPathStr) {
        return 0;
    }
    const char *modelPath = (*env)->GetStringUTFChars(env, modelPathStr, NULL);
    if (!modelPath) {
        return 0;
    }

    struct whisper_context_params cparams = whisper_context_default_params();
    cparams.use_gpu = false;
    cparams.flash_attn = false;

    struct whisper_context *ctx = whisper_init_from_file_with_params(modelPath, cparams);
    (*env)->ReleaseStringUTFChars(env, modelPathStr, modelPath);
    return (jlong) (intptr_t) ctx;
}

JNIEXPORT void JNICALL
Java_com_auritolk_app_AuriTolkWhisperNative_freeContext(
        JNIEnv *env, jclass clazz, jlong contextPtr) {
    (void) env;
    (void) clazz;
    if (contextPtr == 0) {
        return;
    }
    struct whisper_context *ctx = (struct whisper_context *) (intptr_t) contextPtr;
    whisper_free(ctx);
}

/**
 * Runs 100% on-device Whisper transcription (or direct 99-language -> English translation when translate=true).
 * Returns UTF-8 bytes formatted as "<iso_lang>\n<transcribed_text>" so Kotlin never hits ART Modified UTF-8 crashes.
 */
JNIEXPORT jbyteArray JNICALL
Java_com_auritolk_app_AuriTolkWhisperNative_transcribeUtf8(
        JNIEnv *env,
        jclass clazz,
        jlong contextPtr,
        jint numThreads,
        jstring langCodeStr,
        jboolean translateToEnglish,
        jfloatArray audioSamples) {
    (void) clazz;
    if (contextPtr == 0 || !audioSamples) {
        return bytes_from_cstr(env, "en\n");
    }

    struct whisper_context *ctx = (struct whisper_context *) (intptr_t) contextPtr;
    const jsize nSamples = (*env)->GetArrayLength(env, audioSamples);
    if (nSamples <= 0) {
        return bytes_from_cstr(env, "en\n");
    }

    jfloat *pcm = (*env)->GetFloatArrayElements(env, audioSamples, NULL);
    if (!pcm) {
        return bytes_from_cstr(env, "en\n");
    }

    const char *rawLang = langCodeStr ? (*env)->GetStringUTFChars(env, langCodeStr, NULL) : NULL;
    const char *effectiveLang = "auto";
    if (rawLang && rawLang[0] != '\0' && strcmp(rawLang, "auto") != 0) {
        if (whisper_lang_id(rawLang) >= 0) {
            effectiveLang = rawLang;
        } else {
            LOGW("Unknown Whisper language '%s' — falling back to auto-detect", rawLang);
        }
    }

    struct whisper_full_params params = whisper_full_default_params(WHISPER_SAMPLING_GREEDY);
    params.n_threads = numThreads > 0 ? (int) numThreads : 4;
    params.translate = translateToEnglish == JNI_TRUE;
    params.language = effectiveLang;
    params.detect_language = false;
    params.no_context = true;
    params.no_timestamps = true;
    params.single_segment = false;
    params.print_realtime = false;
    params.print_progress = false;
    params.print_timestamps = false;
    params.print_special = false;
    params.suppress_blank = true;
    params.suppress_nst = true;
    params.temperature = 0.0f;
    params.temperature_inc = 0.0f;
    params.no_speech_thold = 0.6f;
    params.greedy.best_of = 1;

    int rc = whisper_full(ctx, params, pcm, (int) nSamples);

    (*env)->ReleaseFloatArrayElements(env, audioSamples, pcm, JNI_ABORT);
    if (rawLang && langCodeStr) {
        (*env)->ReleaseStringUTFChars(env, langCodeStr, rawLang);
    }

    if (rc != 0) {
        LOGE("whisper_full failed with rc=%d", rc);
        return bytes_from_cstr(env, "en\n");
    }

    int langId = whisper_full_lang_id(ctx);
    const char *detected = (langId >= 0) ? whisper_lang_str(langId) : "en";
    if (!detected || detected[0] == '\0') {
        detected = "en";
    }

    int nSegments = whisper_full_n_segments(ctx);
    size_t totalLen = strlen(detected) + 2; // "<lang>\n" + NUL
    for (int i = 0; i < nSegments; ++i) {
        const char *seg = whisper_full_get_segment_text(ctx, i);
        if (seg) {
            totalLen += strlen(seg) + 1;
        }
    }

    char *outBuf = (char *) malloc(totalLen);
    if (!outBuf) {
        return bytes_from_cstr(env, "en\n");
    }

    size_t pos = 0;
    size_t langLen = strlen(detected);
    memcpy(outBuf + pos, detected, langLen);
    pos += langLen;
    outBuf[pos++] = '\n';

    for (int i = 0; i < nSegments; ++i) {
        const char *seg = whisper_full_get_segment_text(ctx, i);
        if (seg && seg[0] != '\0') {
            size_t segLen = strlen(seg);
            memcpy(outBuf + pos, seg, segLen);
            pos += segLen;
        }
    }
    outBuf[pos] = '\0';

    jbyteArray result = bytes_from_cstr(env, outBuf);
    free(outBuf);
    return result;
}

JNIEXPORT jbyteArray JNICALL
Java_com_auritolk_app_AuriTolkWhisperNative_getSystemInfoUtf8(JNIEnv *env, jclass clazz) {
    (void) clazz;
    const char *info = whisper_print_system_info();
    return bytes_from_cstr(env, info ? info : "whisper.cpp");
}
