package com.auritolk.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.languageid.LanguageIdentification
import com.google.mlkit.nl.languageid.LanguageIdentifier
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

/**
 * Custom Tauri v2 Android MainActivity for AuriTolk:
 * - Preserves wry's native RustWebChromeClient (RECORD_AUDIO + MODIFY_AUDIO_SETTINGS).
 * - Activates FLAG_SECURE anti-capture protection on startup.
 * - Exposes a strictly scoped JS bridge (`window.__AURITOLK_ANDROID__`) for:
 *   1) $0 on-device Android SpeechRecognizer (live partial + final transcripts + RMS level)
 *   2) $0 standalone Google ML Kit on-device Language ID + 59-language offline Translation
 *   3) 100% offline Android TextToSpeech with exact UtteranceProgressListener Anti-Echo gating
 *   4) Non-breaking FileProvider Native Share Sheet (.docx/.pdf/.csv/.md/.txt/.srt/.vtt)
 *   5) Android 13+ concealed clipboard (`EXTRA_IS_SENSITIVE`) & live FLAG_SECURE toggle
 *   6) Android Home Screen Widget quick-launch intent routing
 */
class MainActivity : TauriActivity(), TextToSpeech.OnInitListener {
    companion object {
        private const val REQ_RECORD_AUDIO = 4401
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var appWebView: WebView? = null

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    @Volatile
    private var ttsSpeaking: Boolean = false
    private var ttsSafetyReleaseRunnable: Runnable? = null

    private var speechRecognizer: SpeechRecognizer? = null
    @Volatile
    private var sttActive: Boolean = false
    @Volatile
    private var sttContinuous: Boolean = false
    @Volatile
    private var sttLangBcp47: String = ""
    @Volatile
    private var sttPreferOffline: Boolean = true
    @Volatile
    private var fallbackToStandardRecognizer: Boolean = false
    private var pendingSttStart: Triple<String, Boolean, Boolean>? = null
    private var pendingRestartRunnable: Runnable? = null
    private var lastRmsEmitMs: Long = 0L

    private var languageIdentifier: LanguageIdentifier? = null
    private val translators = ConcurrentHashMap<String, Translator>()
    @Volatile
    private var cachedDownloadedPacksJson: String = "[]"

    private var pendingQuickAction: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        try {
            MainActivitySecurity.setAntiCaptureEnabled(this, true)
        } catch (_: Throwable) {
            // Non-fatal fallback
        }
        try {
            tts = TextToSpeech(this, this)
        } catch (_: Throwable) {
            ttsReady = false
        }
        pendingQuickAction = try {
            MainActivitySecurity.extractWidgetQuickAction(intent)
        } catch (_: Throwable) {
            null
        }
    }

    override fun onInit(status: Int) {
        ttsReady = (status == TextToSpeech.SUCCESS)
        if (ttsReady) {
            tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
                override fun onStart(utteranceId: String?) {
                    // Handled synchronously before speak()
                }

                override fun onDone(utteranceId: String?) {
                    handleTtsPlaybackFinished(utteranceId ?: "")
                }

                @Deprecated("Deprecated in Java")
                override fun onError(utteranceId: String?) {
                    handleTtsPlaybackFinished(utteranceId ?: "")
                }

                override fun onError(utteranceId: String?, errorCode: Int) {
                    handleTtsPlaybackFinished(utteranceId ?: "")
                }
            })
        }
    }

    private fun handleTtsPlaybackFinished(utteranceId: String) {
        mainHandler.post {
            ttsSafetyReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
            ttsSafetyReleaseRunnable = null
            emitJsEvent("auritolk-tts-done", JSONObject().put("utteranceId", utteranceId))
            // Keep a 220 ms Anti-Echo tail guard so speaker echo decays before resuming mic capture
            mainHandler.postDelayed({
                ttsSpeaking = false
                if (sttActive && sttContinuous) {
                    beginListeningInternal()
                }
            }, 220L)
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        appWebView = webView
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.addJavascriptInterface(AuriTolkAndroidBridge(), "__AURITOLK_ANDROID__")
        // Refresh downloaded offline packs safely after WebView attaches
        mainHandler.postDelayed({ refreshDownloadedLanguagePacks() }, 400L)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val action = MainActivitySecurity.extractWidgetQuickAction(intent)
        if (!action.isNullOrBlank()) {
            val wv = appWebView
            if (wv != null) {
                dispatchQuickActionToWebView(wv, action)
            } else {
                pendingQuickAction = action
            }
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQ_RECORD_AUDIO) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            val pending = pendingSttStart
            pendingSttStart = null
            if (granted && pending != null) {
                startSpeechOnMainThread(pending.first, pending.second, pending.third)
            } else if (!granted) {
                sttActive = false
                emitJsEvent(
                    "auritolk-stt-error",
                    JSONObject()
                        .put("code", "permission-denied")
                        .put("message", "Microphone permission denied. Allow Microphone in Android App Settings.")
                )
            }
        }
    }

    override fun onDestroy() {
        stopSpeechOnMainThread()
        ttsSafetyReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
        tts?.stop()
        tts?.shutdown()
        tts = null
        ttsReady = false
        languageIdentifier?.close()
        languageIdentifier = null
        translators.values.forEach { translator ->
            try {
                translator.close()
            } catch (_: Exception) {
                // Ignore cleanup errors
            }
        }
        translators.clear()
        super.onDestroy()
    }

    private fun dispatchQuickActionToWebView(webView: WebView, rawAction: String) {
        val safeAction = rawAction.replace(Regex("[^a-zA-Z0-9_-]"), "")
        if (safeAction.isEmpty()) return
        val js = "window.__AURITOLK_PENDING_QUICK__='$safeAction';window.dispatchEvent(new CustomEvent('auritolk-quick-action',{detail:'$safeAction'}));"
        webView.post {
            webView.evaluateJavascript(js, null)
        }
    }

    private fun emitJsEvent(eventName: String, payload: JSONObject) {
        val wv = appWebView ?: return
        val safeName = eventName.replace(Regex("[^a-zA-Z0-9_-]"), "")
        val safeJson = payload
            .toString()
            .replace("\u2028", "\\u2028")
            .replace("\u2029", "\\u2029")
        val js = "window.dispatchEvent(new CustomEvent('$safeName',{detail:$safeJson}));"
        wv.post {
            wv.evaluateJavascript(js, null)
        }
    }

    private fun startSpeechOnMainThread(langBcp47: String, continuous: Boolean, preferOffline: Boolean) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingSttStart = Triple(langBcp47, continuous, preferOffline)
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), REQ_RECORD_AUDIO)
            return
        }

        sttLangBcp47 = langBcp47.trim()
        sttContinuous = continuous
        sttPreferOffline = preferOffline
        sttActive = true
        fallbackToStandardRecognizer = false
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null

        if (!ttsSpeaking) {
            beginListeningInternal()
        }
    }

    private fun stopSpeechOnMainThread() {
        sttActive = false
        sttContinuous = false
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
            // Ignore recognizer teardown edge cases
        }
        speechRecognizer = null
    }

    private fun destroyRecognizerInstance() {
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
            // Ignore
        }
        speechRecognizer = null
    }

    private fun createRecognizerForSession(): SpeechRecognizer? {
        if (sttPreferOffline &&
            !fallbackToStandardRecognizer &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        ) {
            return try {
                SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            } catch (_: Exception) {
                fallbackToStandardRecognizer = true
                if (SpeechRecognizer.isRecognitionAvailable(this)) {
                    SpeechRecognizer.createSpeechRecognizer(this)
                } else {
                    null
                }
            }
        }
        if (SpeechRecognizer.isRecognitionAvailable(this)) {
            return SpeechRecognizer.createSpeechRecognizer(this)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && SpeechRecognizer.isOnDeviceRecognitionAvailable(this)) {
            return SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
        }
        return null
    }

    private fun beginListeningInternal() {
        if (!sttActive || ttsSpeaking) return
        destroyRecognizerInstance()

        val recognizer = createRecognizerForSession()
        if (recognizer == null) {
            sttActive = false
            emitJsEvent(
                "auritolk-stt-error",
                JSONObject()
                    .put("code", "service-unavailable")
                    .put("message", "No Android Speech Recognition service is enabled on this device.")
            )
            return
        }

        speechRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                emitJsEvent("auritolk-stt-state", JSONObject().put("state", "listening"))
            }

            override fun onBeginningOfSpeech() {}

            override fun onRmsChanged(rmsdB: Float) {
                val now = System.currentTimeMillis()
                if (now - lastRmsEmitMs < 60L) return
                lastRmsEmitMs = now
                val normalized = ((rmsdB + 2.0f) / 12.0f).coerceIn(0.0f, 1.0f)
                emitJsEvent("auritolk-stt-rms", JSONObject().put("level", normalized.toDouble()))
            }

            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                emitJsEvent("auritolk-stt-rms", JSONObject().put("level", 0.0))
            }

            override fun onPartialResults(partialResults: Bundle?) {
                val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty() && sttActive && !ttsSpeaking) {
                    emitJsEvent("auritolk-stt-partial", JSONObject().put("text", text))
                }
            }

            override fun onResults(results: Bundle?) {
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                emitJsEvent("auritolk-stt-rms", JSONObject().put("level", 0.0))
                if (text.isNotEmpty() && !ttsSpeaking) {
                    emitJsEvent("auritolk-stt-final", JSONObject().put("text", text))
                }
                if (sttActive && sttContinuous) {
                    if (!ttsSpeaking) {
                        scheduleRestart(240L)
                    }
                } else {
                    sttActive = false
                    emitJsEvent("auritolk-stt-state", JSONObject().put("state", "idle"))
                }
            }

            override fun onError(error: Int) {
                emitJsEvent("auritolk-stt-rms", JSONObject().put("level", 0.0))
                if (!sttActive) return

                // If strict on-device recognizer rejects a specific language pack, fall back to standard recognizer cleanly
                if (!fallbackToStandardRecognizer &&
                    (error == SpeechRecognizer.ERROR_LANGUAGE_NOT_SUPPORTED ||
                        error == SpeechRecognizer.ERROR_LANGUAGE_UNAVAILABLE ||
                        error == SpeechRecognizer.ERROR_CLIENT ||
                        error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED)
                ) {
                    fallbackToStandardRecognizer = true
                    scheduleRestart(220L)
                    return
                }

                // In continuous meeting mode, silence / no-match / busy errors simply restart smoothly
                if (sttContinuous && (
                        error == SpeechRecognizer.ERROR_NO_MATCH ||
                            error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                            error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                    )
                ) {
                    scheduleRestart(if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) 500L else 320L)
                    return
                }

                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    sttActive = false
                    emitJsEvent(
                        "auritolk-stt-error",
                        JSONObject()
                            .put("code", "no-speech")
                            .put("message", "No speech detected — tap the button again and speak clearly near the mic.")
                    )
                    emitJsEvent("auritolk-stt-state", JSONObject().put("state", "idle"))
                    return
                }

                val readable = when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> "Microphone permission is required for live speech."
                    SpeechRecognizer.ERROR_AUDIO -> "Audio recording error — check Bluetooth headset or microphone."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                        "Offline speech pack for this language is not downloaded on Android Settings yet."
                    else -> "Speech recognizer interrupted (code $error). Tap again to resume."
                }
                sttActive = false
                emitJsEvent(
                    "auritolk-stt-error",
                    JSONObject()
                        .put("code", "error-$error")
                        .put("message", readable)
                )
                emitJsEvent("auritolk-stt-state", JSONObject().put("state", "idle"))
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            if (sttPreferOffline) {
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            val requestedLang = sttLangBcp47
            if (requestedLang.isNotEmpty() && !requestedLang.equals("auto", ignoreCase = true)) {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, requestedLang)
            } else {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag())
                if (Build.VERSION.SDK_INT >= 34) {
                    putExtra("android.speech.extra.ENABLE_LANGUAGE_DETECTION", true)
                    putExtra("android.speech.extra.ENABLE_LANGUAGE_SWITCH", "balanced")
                }
            }
        }

        try {
            recognizer.startListening(intent)
        } catch (e: Exception) {
            sttActive = false
            emitJsEvent(
                "auritolk-stt-error",
                JSONObject()
                    .put("code", "start-failed")
                    .put("message", e.localizedMessage ?: "Failed to start Android SpeechRecognizer.")
            )
            emitJsEvent("auritolk-stt-state", JSONObject().put("state", "idle"))
        }
    }

    private fun scheduleRestart(delayMs: Long) {
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = Runnable {
            pendingRestartRunnable = null
            if (sttActive && !ttsSpeaking) {
                beginListeningInternal()
            }
        }
        pendingRestartRunnable = r
        mainHandler.postDelayed(r, delayMs)
    }

    private fun normalizeToMlKitLang(rawCode: String): String? {
        val clean = rawCode.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || clean == "auto" || clean == "und") return null
        val base = clean.substringBefore('-').substringBefore('_')
        return when (base) {
            "zh", "yue", "cmn" -> TranslateLanguage.CHINESE
            "tl", "fil" -> TranslateLanguage.TAGALOG
            "nb", "no" -> TranslateLanguage.NORWEGIAN
            "he", "iw" -> TranslateLanguage.HEBREW
            "ms" -> TranslateLanguage.MALAY
            "id", "in" -> TranslateLanguage.INDONESIAN
            "ta" -> TranslateLanguage.TAMIL
            else -> TranslateLanguage.fromLanguageTag(base)
        }
    }

    private fun getOrCreateTranslator(srcMlKit: String, dstMlKit: String): Translator {
        val key = "$srcMlKit->$dstMlKit"
        return translators.computeIfAbsent(key) {
            val options = TranslatorOptions.Builder()
                .setSourceLanguage(srcMlKit)
                .setTargetLanguage(dstMlKit)
                .build()
            Translation.getClient(options)
        }
    }

    private fun refreshDownloadedLanguagePacks() {
        try {
            val manager = RemoteModelManager.getInstance()
            manager.getDownloadedModels(TranslateRemoteModel::class.java)
                .addOnSuccessListener { models ->
                    val sorted = models.map { it.language }.distinct().sorted()
                    val arr = JSONArray()
                    sorted.forEach { arr.put(it) }
                    cachedDownloadedPacksJson = arr.toString()
                    emitJsEvent("auritolk-packs-updated", JSONObject().put("packs", arr))
                }
        } catch (_: Throwable) {
            // Keep cached list safely if ML Kit model manager is unavailable
        }
    }

    private fun executeMlKitTranslation(
        reqId: String,
        text: String,
        resolvedSourceCode: String,
        targetCode: String
    ) {
        val srcMlKit = normalizeToMlKitLang(resolvedSourceCode)
        val dstMlKit = normalizeToMlKitLang(targetCode)

        if (srcMlKit == null || dstMlKit == null) {
            emitJsEvent(
                "auritolk-translate-result",
                JSONObject()
                    .put("reqId", reqId)
                    .put("detectedLang", resolvedSourceCode)
                    .put("targetLang", targetCode)
                    .put("translatedText", text)
                    .put("engine", "unsupported-pair")
                    .put("error", "On-device ML Kit does not have a pack for $resolvedSourceCode -> $targetCode yet.")
            )
            return
        }

        if (srcMlKit == dstMlKit) {
            emitJsEvent(
                "auritolk-translate-result",
                JSONObject()
                    .put("reqId", reqId)
                    .put("detectedLang", resolvedSourceCode)
                    .put("targetLang", targetCode)
                    .put("translatedText", text)
                    .put("engine", "same-language")
                    .put("error", "")
            )
            return
        }

        try {
            val translator = getOrCreateTranslator(srcMlKit, dstMlKit)
            val conditions = DownloadConditions.Builder().build()
            translator.downloadModelIfNeeded(conditions)
                .addOnSuccessListener {
                    refreshDownloadedLanguagePacks()
                    translator.translate(text)
                        .addOnSuccessListener { translated ->
                            emitJsEvent(
                                "auritolk-translate-result",
                                JSONObject()
                                    .put("reqId", reqId)
                                    .put("detectedLang", resolvedSourceCode)
                                    .put("targetLang", targetCode)
                                    .put("translatedText", translated)
                                    .put("engine", "mlkit-on-device")
                                    .put("error", "")
                            )
                        }
                        .addOnFailureListener { err ->
                            emitJsEvent(
                                "auritolk-translate-result",
                                JSONObject()
                                    .put("reqId", reqId)
                                    .put("detectedLang", resolvedSourceCode)
                                    .put("targetLang", targetCode)
                                    .put("translatedText", text)
                                    .put("engine", "mlkit-error")
                                    .put("error", err.localizedMessage ?: "Translation failed.")
                            )
                        }
                }
                .addOnFailureListener { err ->
                    emitJsEvent(
                        "auritolk-translate-result",
                        JSONObject()
                            .put("reqId", reqId)
                            .put("detectedLang", resolvedSourceCode)
                            .put("targetLang", targetCode)
                            .put("translatedText", text)
                            .put("engine", "mlkit-pack-needed")
                            .put(
                                "error",
                                err.localizedMessage
                                    ?: "Offline language pack not yet downloaded. Download it once in Models & Privacy."
                            )
                    )
                }
        } catch (err: Throwable) {
            emitJsEvent(
                "auritolk-translate-result",
                JSONObject()
                    .put("reqId", reqId)
                    .put("detectedLang", resolvedSourceCode)
                    .put("targetLang", targetCode)
                    .put("translatedText", text)
                    .put("engine", "mlkit-error")
                    .put("error", err.localizedMessage ?: "On-device translator unavailable.")
            )
        }
    }

    inner class AuriTolkAndroidBridge {
        @JavascriptInterface
        fun startSpeechRecognition(langBcp47: String, continuous: Boolean, preferOffline: Boolean): Boolean {
            runOnUiThread {
                startSpeechOnMainThread(langBcp47, continuous, preferOffline)
            }
            return true
        }

        @JavascriptInterface
        fun stopSpeechRecognition() {
            runOnUiThread {
                stopSpeechOnMainThread()
                emitJsEvent("auritolk-stt-state", JSONObject().put("state", "idle"))
            }
        }

        @JavascriptInterface
        fun translateText(
            reqId: String,
            text: String,
            sourceLang: String,
            targetLang: String,
            fallbackSourceLang: String
        ): Boolean {
            val clean = text.trim()
            if (clean.isEmpty()) return false

            val wantsAuto = sourceLang.isBlank() || sourceLang.equals("auto", ignoreCase = true)
            if (!wantsAuto) {
                executeMlKitTranslation(reqId, clean, sourceLang, targetLang)
                return true
            }

            try {
                val identifier = languageIdentifier ?: LanguageIdentification.getClient().also { languageIdentifier = it }
                identifier.identifyLanguage(clean)
                    .addOnSuccessListener { langTag ->
                        val detected = if (langTag.isNullOrBlank() || langTag == "und") {
                            fallbackSourceLang.ifBlank { "en" }
                        } else {
                            langTag.substringBefore('-').lowercase(Locale.ROOT)
                        }
                        executeMlKitTranslation(reqId, clean, detected, targetLang)
                    }
                    .addOnFailureListener {
                        val fallback = fallbackSourceLang.ifBlank { "en" }
                        executeMlKitTranslation(reqId, clean, fallback, targetLang)
                    }
            } catch (_: Throwable) {
                val fallback = fallbackSourceLang.ifBlank { "en" }
                executeMlKitTranslation(reqId, clean, fallback, targetLang)
            }
            return true
        }

        @JavascriptInterface
        fun listDownloadedLanguagePacks(): String {
            refreshDownloadedLanguagePacks()
            return cachedDownloadedPacksJson
        }

        @JavascriptInterface
        fun downloadLanguagePack(langCode: String): Boolean {
            val mlCode = normalizeToMlKitLang(langCode) ?: return false
            emitJsEvent(
                "auritolk-pack-status",
                JSONObject().put("langCode", langCode).put("status", "downloading").put("error", "")
            )
            return try {
                val model = TranslateRemoteModel.Builder(mlCode).build()
                val conditions = DownloadConditions.Builder().build()
                RemoteModelManager.getInstance().download(model, conditions)
                    .addOnSuccessListener {
                        refreshDownloadedLanguagePacks()
                        emitJsEvent(
                            "auritolk-pack-status",
                            JSONObject().put("langCode", langCode).put("status", "ready").put("error", "")
                        )
                    }
                    .addOnFailureListener { err ->
                        emitJsEvent(
                            "auritolk-pack-status",
                            JSONObject()
                                .put("langCode", langCode)
                                .put("status", "error")
                                .put("error", err.localizedMessage ?: "Failed to download offline pack.")
                        )
                    }
                true
            } catch (err: Throwable) {
                emitJsEvent(
                    "auritolk-pack-status",
                    JSONObject()
                        .put("langCode", langCode)
                        .put("status", "error")
                        .put("error", err.localizedMessage ?: "Offline pack manager unavailable.")
                )
                false
            }
        }

        @JavascriptInterface
        fun deleteLanguagePack(langCode: String): Boolean {
            val mlCode = normalizeToMlKitLang(langCode) ?: return false
            return try {
                val model = TranslateRemoteModel.Builder(mlCode).build()
                RemoteModelManager.getInstance().deleteDownloadedModel(model)
                    .addOnSuccessListener {
                        refreshDownloadedLanguagePacks()
                        emitJsEvent(
                            "auritolk-pack-status",
                            JSONObject().put("langCode", langCode).put("status", "deleted").put("error", "")
                        )
                    }
                    .addOnFailureListener { err ->
                        emitJsEvent(
                            "auritolk-pack-status",
                            JSONObject()
                                .put("langCode", langCode)
                                .put("status", "error")
                                .put("error", err.localizedMessage ?: "Failed to delete offline pack.")
                        )
                    }
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun wipeLanguagePacks(): Boolean {
            return try {
                val manager = RemoteModelManager.getInstance()
                manager.getDownloadedModels(TranslateRemoteModel::class.java)
                    .addOnSuccessListener { models ->
                        if (models.isEmpty()) {
                            cachedDownloadedPacksJson = "[]"
                            emitJsEvent("auritolk-packs-updated", JSONObject().put("packs", JSONArray()))
                            return@addOnSuccessListener
                        }
                        var remaining = models.size
                        models.forEach { model ->
                            manager.deleteDownloadedModel(model).addOnCompleteListener {
                                remaining -= 1
                                if (remaining <= 0) {
                                    refreshDownloadedLanguagePacks()
                                }
                            }
                        }
                    }
                true
            } catch (_: Throwable) {
                false
            }
        }

        @JavascriptInterface
        fun speak(text: String, bcp47: String, rate: Float): Boolean {
            val clean = text.trim()
            if (clean.isEmpty() || !ttsReady) return false
            val engine = tts ?: return false
            val clampedRate = rate.coerceIn(0.7f, 1.5f)
            val utteranceId = "auritolk-${System.currentTimeMillis()}"
            runOnUiThread {
                try {
                    ttsSpeaking = true
                    // Pause active STT immediately so Anti-Echo prevents self-transcription
                    pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
                    pendingRestartRunnable = null
                    try {
                        speechRecognizer?.cancel()
                    } catch (_: Exception) {
                        // Ignore
                    }

                    val locale = Locale.forLanguageTag(if (bcp47.isBlank()) "en-US" else bcp47)
                    val langRes = engine.setLanguage(locale)
                    if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                        engine.setLanguage(Locale.US)
                    }
                    engine.setSpeechRate(clampedRate)
                    engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, utteranceId)

                    // Safety release timer in case OEM TTS engine omits UtteranceProgressListener callback
                    ttsSafetyReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
                    val maxDurationMs = ((clean.length * 85L) / clampedRate).toLong().coerceIn(2500L, 12000L)
                    val safety = Runnable {
                        if (ttsSpeaking) {
                            handleTtsPlaybackFinished(utteranceId)
                        }
                    }
                    ttsSafetyReleaseRunnable = safety
                    mainHandler.postDelayed(safety, maxDurationMs)
                } catch (_: Exception) {
                    handleTtsPlaybackFinished(utteranceId)
                }
            }
            return true
        }

        @JavascriptInterface
        fun stopTts() {
            runOnUiThread {
                try {
                    tts?.stop()
                } catch (_: Exception) {
                    // Ignore
                }
                ttsSafetyReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
                ttsSafetyReleaseRunnable = null
                ttsSpeaking = false
            }
        }

        @JavascriptInterface
        fun setAntiCapture(enabled: Boolean) {
            MainActivitySecurity.setAntiCaptureEnabled(this@MainActivity, enabled)
        }

        @JavascriptInterface
        fun consumePendingQuickAction(): String {
            val raw = pendingQuickAction ?: return ""
            pendingQuickAction = null
            return raw.replace(Regex("[^a-zA-Z0-9_-]"), "")
        }

        @JavascriptInterface
        fun copyConcealed(label: String, text: String): Boolean {
            return try {
                val safeLabel = if (label.isBlank()) "AuriTolk Summary" else label
                runOnUiThread {
                    try {
                        MainActivitySecurity.copyConcealedText(this@MainActivity, safeLabel, text)
                    } catch (_: Exception) {
                        // Ignore clipboard edge cases on restricted OEM builds
                    }
                }
                true
            } catch (_: Exception) {
                false
            }
        }

        @JavascriptInterface
        fun shareOrSaveFile(filename: String, mimeType: String, base64Data: String): Boolean {
            return try {
                val safeName = filename
                    .replace(Regex("[^a-zA-Z0-9._-]"), "_")
                    .trimStart('.')
                    .ifBlank { "auritolk-export.txt" }
                val shareDir = File(cacheDir, "auritolk-share")
                if (!shareDir.exists()) {
                    shareDir.mkdirs()
                }
                shareDir.listFiles()?.forEach { old ->
                    if (System.currentTimeMillis() - old.lastModified() > 300_000L) {
                        old.delete()
                    }
                }
                val outFile = File(shareDir, safeName)
                val bytes = Base64.decode(base64Data, Base64.DEFAULT)
                outFile.writeBytes(bytes)

                val contentUri = FileProvider.getUriForFile(
                    this@MainActivity,
                    "${packageName}.fileprovider",
                    outFile
                )
                val safeMime = if (mimeType.isBlank()) "*/*" else mimeType.substringBefore(';').trim()
                val sendIntent = Intent(Intent.ACTION_SEND).apply {
                    type = safeMime
                    putExtra(Intent.EXTRA_STREAM, contentUri)
                    putExtra(Intent.EXTRA_SUBJECT, safeName)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                val chooser = Intent.createChooser(sendIntent, "Share $safeName")
                runOnUiThread {
                    startActivity(chooser)
                }
                true
            } catch (_: Exception) {
                false
            }
        }
    }
}
