package com.auritolk.app

import android.content.res.AssetManager

/**
 * Minimal JNI binding for AuriTolk's embedded on-device whisper.cpp (v1.9.6) engine.
 * Preserved from R8/ProGuard obfuscation via proguard-rules.pro.
 */
object AuriTolkWhisperNative {
    @Volatile
    var libraryLoaded: Boolean = false
        private set

    @Volatile
    var loadError: String? = null
        private set

    init {
        try {
            System.loadLibrary("auritolk_whisper")
            libraryLoaded = true
        } catch (t: Throwable) {
            libraryLoaded = false
            loadError = t.message ?: t.javaClass.simpleName
        }
    }

    @JvmStatic
    external fun initFromAsset(assetManager: AssetManager, assetPath: String): Long

    @JvmStatic
    external fun initFromFile(modelPath: String): Long

    @JvmStatic
    external fun freeContext(contextPtr: Long)

    @JvmStatic
    external fun transcribeUtf8(
        contextPtr: Long,
        numThreads: Int,
        langCode: String,
        translateToEnglish: Boolean,
        audioSamples: FloatArray
    ): ByteArray

    @JvmStatic
    external fun getSystemInfoUtf8(): ByteArray
}
