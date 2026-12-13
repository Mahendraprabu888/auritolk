package com.auritolk.app

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import android.util.Log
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
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ConcurrentLinkedQueue

/**
 * Custom Tauri v2 Android MainActivity for AuriTolk:
 * - Preserves wry's native RustWebChromeClient (RECORD_AUDIO + MODIFY_AUDIO_SETTINGS).
 * - Activates FLAG_SECURE anti-capture protection on startup.
 * - Exposes a strictly scoped JS bridge (`window.__AURITOLK_ANDROID__`) for:
 *   1) $0 Android SpeechRecognizer with sessionId isolation & 4-tier OEM compatibility fallback
 *   2) $0 standalone Google ML Kit on-device Language ID + 59-language offline Translation
 *   3) 100% offline Android TextToSpeech with exact UtteranceProgressListener Anti-Echo gating
 *   4) Non-breaking FileProvider Native Share Sheet (.docx/.pdf/.csv/.md/.txt/.srt/.vtt)
 *   5) Native Android PrintManager PDF export, concealed clipboard, live FLAG_SECURE toggle & Widget routing
 */
class MainActivity : TauriActivity(), TextToSpeech.OnInitListener {
    companion object {
        private const val TAG_MAIN = "AuriTolkMain"
        private const val REQ_RECORD_AUDIO = 4401
        private const val REQ_CAMERA = 4402
        private const val REQ_POST_NOTIFICATIONS = 4403
        // Recognizer compatibility tiers:
        // 0 = API 31+ strict on-device recognizer + EXTRA_PREFER_OFFLINE + requested language
        // 1 = Standard device recognizer + EXTRA_PREFER_OFFLINE + requested language
        // 2 = Standard device recognizer without EXTRA_PREFER_OFFLINE + requested language
        // 3 = Standard device recognizer without EXTRA_PREFER_OFFLINE and without EXTRA_LANGUAGE (OEM default)
        private const val TIER_STRICT_ON_DEVICE = 0
        private const val TIER_STANDARD_PREFER_OFFLINE = 1
        private const val TIER_STANDARD_COMPAT = 2
        private const val TIER_STANDARD_DEFAULT_LOCALE = 3
    }

    private data class PendingSttRequest(
        val sessionId: String,
        val langBcp47: String,
        val continuous: Boolean,
        val preferOffline: Boolean,
        val targetLangHint: String
    )

    private val mainHandler = Handler(Looper.getMainLooper())
    private var appWebView: WebView? = null

    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    @Volatile
    private var ttsSpeaking: Boolean = false
    private var ttsSafetyReleaseRunnable: Runnable? = null

    private var whisperEngine: AuriTolkWhisperEngine? = null
    private var audioRouter: AuriTolkAudioRouter? = null
    private var ocrEngine: AuriTolkOcrEngine? = null
    @Volatile
    private var usingWhisperStt: Boolean = false
    @Volatile
    private var sttTargetLangHint: String = "en"
    @Volatile
    private var isAppInForeground: Boolean = true
    @Volatile
    private var liveSessionMode: String = "conversation" // listening | conversation | text-only | meeting
    @Volatile
    private var liveUserLang: String = "en"
    @Volatile
    private var livePartnerLang: String = "auto"
    @Volatile
    private var liveLastPartnerLang: String = ""
    @Volatile
    private var liveTtsRate: Float = 1.0f
    @Volatile
    private var liveSpeakAloud: Boolean = true
    @Volatile
    private var pausedForCallOrNotification: Boolean = false
    @Volatile
    private var requestedPostNotificationsOnce: Boolean = false
    private val bufferedBgTurns = ConcurrentLinkedQueue<JSONObject>()

    private var speechRecognizer: SpeechRecognizer? = null
    @Volatile
    private var sttActive: Boolean = false
    @Volatile
    private var activeSttSessionId: String = ""
    @Volatile
    private var sttContinuous: Boolean = false
    @Volatile
    private var sttLangBcp47: String = ""
    @Volatile
    private var sttPreferOffline: Boolean = true
    @Volatile
    private var sttFallbackTier: Int = TIER_STRICT_ON_DEVICE
    @Volatile
    private var rememberedMinTier: Int = TIER_STRICT_ON_DEVICE
    private var pendingSttRequest: PendingSttRequest? = null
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
        try {
            audioRouter = AuriTolkAudioRouter(applicationContext) { pausedForCall ->
                pausedForCallOrNotification = pausedForCall
                if (pausedForCall) {
                    try {
                        tts?.stop()
                    } catch (_: Throwable) {
                        // Ignore
                    }
                    ttsSpeaking = false
                }
                emitJsEvent(
                    "auritolk-bg-control",
                    JSONObject().put("action", if (pausedForCall) "call-pause" else "call-resume")
                )
            }
            ocrEngine = AuriTolkOcrEngine()
            AuriTolkAudioService.controlListener = { action ->
                handleBackgroundControlAction(action)
            }
        } catch (_: Throwable) {
            // Non-fatal fallback
        }
        try {
            val engine = AuriTolkWhisperEngine(
                applicationContext,
                object : AuriTolkWhisperEngine.Callbacks {
                    override fun isTtsSpeaking(): Boolean = ttsSpeaking || pausedForCallOrNotification

                    override fun hasLocalMlKitPack(isoLang: String): Boolean {
                        val clean = isoLang.trim().lowercase(Locale.ROOT)
                        if (clean.isEmpty()) return false
                        return cachedDownloadedPacksJson.contains("\"$clean\"")
                    }

                    override fun onState(sessionId: String, state: String) {
                        if (state == "idle" && sessionId == activeSttSessionId) {
                            sttActive = false
                        }
                        emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", state))
                    }

                    override fun onRms(sessionId: String, level: Double) {
                        if (isAppInForeground) {
                            emitSttEvent("auritolk-stt-rms", sessionId, JSONObject().put("level", level))
                        }
                    }

                    override fun onPartial(sessionId: String, text: String) {
                        if (isAppInForeground) {
                            emitSttEvent("auritolk-stt-partial", sessionId, JSONObject().put("text", text))
                        }
                    }

                    override fun onFinal(
                        sessionId: String,
                        text: String,
                        detectedLang: String,
                        englishFallback: String
                    ) {
                        if (isAppInForeground) {
                            val payload = JSONObject()
                                .put("text", text)
                                .put("detectedLang", detectedLang)
                            if (englishFallback.isNotEmpty()) {
                                payload.put("englishText", englishFallback)
                            }
                            emitSttEvent("auritolk-stt-final", sessionId, payload)
                        } else {
                            // Approach A: Execute full on-device translate + private/speaker TTS natively
                            // while screen is locked or app is minimized, and buffer turn for UI resume!
                            handleBackgroundFinalTurn(text, detectedLang, englishFallback)
                        }
                    }

                    override fun onError(sessionId: String, code: String, message: String) {
                        if (sessionId == activeSttSessionId) {
                            sttActive = false
                        }
                        emitSttEvent(
                            "auritolk-stt-error",
                            sessionId,
                            JSONObject().put("code", code).put("message", message)
                        )
                    }
                }
            )
            whisperEngine = engine
            when (pendingQuickAction) {
                "whisper_selftest" -> {
                    pendingQuickAction = null
                    Thread({ engine.runSelfTest() }, "AuriTolk-WhisperSelfTest").apply { isDaemon = true }.start()
                }
                "fgs_selftest" -> {
                    pendingQuickAction = null
                    runFgsSelfTest()
                }
                else -> {
                    mainHandler.postDelayed({ engine.prewarmAsync() }, 1200L)
                }
            }
        } catch (_: Throwable) {
            whisperEngine = null
        }
    }

    override fun onResume() {
        super.onResume()
        isAppInForeground = true
        if (bufferedBgTurns.isNotEmpty()) {
            emitJsEvent("auritolk-bg-sync", JSONObject().put("count", bufferedBgTurns.size))
        }
    }

    override fun onPause() {
        isAppInForeground = false
        super.onPause()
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
                if (sttActive && sttContinuous && !usingWhisperStt) {
                    beginListeningInternal(activeSttSessionId)
                }
            }, 220L)
        }
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        appWebView = webView
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.addJavascriptInterface(AuriTolkAndroidBridge(), "__AURITOLK_ANDROID__")
        mainHandler.postDelayed({ refreshDownloadedLanguagePacks() }, 400L)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val action = MainActivitySecurity.extractWidgetQuickAction(intent)
        if (action == "whisper_selftest") {
            Thread({ whisperEngine?.runSelfTest() }, "AuriTolk-WhisperSelfTest").apply { isDaemon = true }.start()
            return
        }
        if (action == "fgs_selftest") {
            runFgsSelfTest()
            return
        }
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
            val pending = pendingSttRequest
            pendingSttRequest = null
            if (granted && pending != null) {
                startSpeechOnMainThread(
                    pending.sessionId,
                    pending.langBcp47,
                    pending.continuous,
                    pending.preferOffline,
                    pending.targetLangHint
                )
            } else if (!granted && pending != null) {
                if (pending.sessionId == activeSttSessionId) {
                    sttActive = false
                }
                emitSttEvent(
                    "auritolk-stt-error",
                    pending.sessionId,
                    JSONObject()
                        .put("code", "permission-denied")
                        .put("message", "Microphone permission denied. Allow Microphone in Android App Settings.")
                )
            }
        } else if (requestCode == REQ_CAMERA) {
            val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
            emitJsEvent("auritolk-camera-permission", JSONObject().put("granted", granted))
        }
    }

    override fun onDestroy() {
        AuriTolkAudioService.controlListener = null
        stopSpeechOnMainThread(null, false)
        stopBackgroundServiceInternal()
        audioRouter?.resetToNormal()
        audioRouter = null
        ocrEngine?.release()
        ocrEngine = null
        whisperEngine?.release()
        whisperEngine = null
        ttsSafetyReleaseRunnable?.let { mainHandler.removeCallbacks(it) }
        tts?.stop()
        tts?.shutdown()
        tts = null
        ttsReady = false
        try {
            languageIdentifier?.close()
        } catch (_: Throwable) {
            // Ignore
        }
        languageIdentifier = null
        translators.values.forEach { translator ->
            try {
                translator.close()
            } catch (_: Throwable) {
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

    private fun emitSttEvent(eventName: String, sessionId: String, payload: JSONObject) {
        payload.put("sessionId", sessionId)
        emitJsEvent(eventName, payload)
    }

    private fun startSpeechOnMainThread(
        sessionId: String,
        langBcp47: String,
        continuous: Boolean,
        preferOffline: Boolean,
        targetLangHint: String = sttTargetLangHint
    ) {
        activeSttSessionId = sessionId
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            pendingSttRequest = PendingSttRequest(sessionId, langBcp47, continuous, preferOffline, targetLangHint)
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.RECORD_AUDIO), REQ_RECORD_AUDIO)
            return
        }

        sttLangBcp47 = langBcp47.trim()
        sttContinuous = continuous
        sttPreferOffline = preferOffline
        sttTargetLangHint = targetLangHint.ifBlank { "en" }
        sttActive = true
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null

        // Primary engine: 100% self-contained on-device whisper.cpp + direct Android AudioRecord
        // (zero external Google/Honor RecognitionService dependency -> zero code 9 / code 12 failures)
        val wEngine = whisperEngine
        if (wEngine != null && wEngine.isAvailable()) {
            destroyRecognizerInstance()
            usingWhisperStt = true
            val started = wEngine.startSession(sessionId, sttLangBcp47, continuous, sttTargetLangHint)
            if (started) {
                return
            }
            usingWhisperStt = false
        }

        // Graceful fallback only if native Whisper library/model is absent
        usingWhisperStt = false
        sttFallbackTier = if (preferOffline) rememberedMinTier else maxOf(rememberedMinTier, TIER_STANDARD_COMPAT)
        if (!ttsSpeaking) {
            beginListeningInternal(sessionId)
        }
    }

    private fun stopSpeechOnMainThread(expectedSessionId: String?, flush: Boolean = false) {
        // Ignore stale stop requests if a newer session has already started
        if (!expectedSessionId.isNullOrBlank() && expectedSessionId != activeSttSessionId) {
            return
        }
        if (usingWhisperStt) {
            if (!flush) {
                sttActive = false
                sttContinuous = false
            }
            whisperEngine?.stopSession(expectedSessionId, flush)
            return
        }
        val stoppedId = activeSttSessionId
        sttActive = false
        sttContinuous = false
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingRestartRunnable = null
        destroyRecognizerInstance()
        if (stoppedId.isNotEmpty() && !expectedSessionId.isNullOrBlank()) {
            emitSttEvent("auritolk-stt-state", stoppedId, JSONObject().put("state", "idle"))
        }
    }

    private fun destroyRecognizerInstance() {
        try {
            speechRecognizer?.cancel()
            speechRecognizer?.destroy()
        } catch (_: Exception) {
            // Ignore recognizer teardown edge cases
        }
        speechRecognizer = null
    }

    private fun createRecognizerForTier(tier: Int): SpeechRecognizer? {
        if (tier == TIER_STRICT_ON_DEVICE &&
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
            SpeechRecognizer.isOnDeviceRecognitionAvailable(this)
        ) {
            return try {
                SpeechRecognizer.createOnDeviceSpeechRecognizer(this)
            } catch (_: Exception) {
                sttFallbackTier = TIER_STANDARD_PREFER_OFFLINE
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

    private fun beginListeningInternal(sessionId: String) {
        if (!sttActive || ttsSpeaking || sessionId != activeSttSessionId) return
        destroyRecognizerInstance()

        // Skip strict on-device tier if the OS doesn't advertise it
        if (sttFallbackTier == TIER_STRICT_ON_DEVICE &&
            (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || !SpeechRecognizer.isOnDeviceRecognitionAvailable(this))
        ) {
            sttFallbackTier = TIER_STANDARD_PREFER_OFFLINE
        }

        val currentTier = sttFallbackTier
        val recognizer = createRecognizerForTier(currentTier)
        if (recognizer == null) {
            sttActive = false
            emitSttEvent(
                "auritolk-stt-error",
                sessionId,
                JSONObject()
                    .put("code", "service-unavailable")
                    .put("message", "No Android Speech Recognition service is enabled on this device.")
            )
            emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "idle"))
            return
        }

        speechRecognizer = recognizer
        recognizer.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                if (sessionId != activeSttSessionId || !sttActive) return
                // Cache working tier so subsequent taps start instantaneously on this phone
                if (currentTier > rememberedMinTier && currentTier <= TIER_STANDARD_COMPAT) {
                    rememberedMinTier = currentTier
                }
                emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "listening"))
            }

            override fun onBeginningOfSpeech() {}

            override fun onRmsChanged(rmsdB: Float) {
                if (sessionId != activeSttSessionId || !sttActive) return
                val now = System.currentTimeMillis()
                if (now - lastRmsEmitMs < 60L) return
                lastRmsEmitMs = now
                val normalized = ((rmsdB + 2.0f) / 12.0f).coerceIn(0.0f, 1.0f)
                emitSttEvent("auritolk-stt-rms", sessionId, JSONObject().put("level", normalized.toDouble()))
            }

            override fun onBufferReceived(buffer: ByteArray?) {}

            override fun onEndOfSpeech() {
                if (sessionId != activeSttSessionId) return
                emitSttEvent("auritolk-stt-rms", sessionId, JSONObject().put("level", 0.0))
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (sessionId != activeSttSessionId || !sttActive || ttsSpeaking) return
                val list = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                if (text.isNotEmpty()) {
                    emitSttEvent("auritolk-stt-partial", sessionId, JSONObject().put("text", text))
                }
            }

            override fun onResults(results: Bundle?) {
                if (sessionId != activeSttSessionId) return
                val list = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val text = list?.firstOrNull()?.trim().orEmpty()
                emitSttEvent("auritolk-stt-rms", sessionId, JSONObject().put("level", 0.0))
                if (text.isNotEmpty() && !ttsSpeaking) {
                    emitSttEvent("auritolk-stt-final", sessionId, JSONObject().put("text", text))
                }
                if (sttActive && sttContinuous) {
                    if (!ttsSpeaking) {
                        scheduleRestart(sessionId, 240L)
                    }
                } else {
                    sttActive = false
                    emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "idle"))
                }
            }

            override fun onError(error: Int) {
                if (sessionId != activeSttSessionId || !sttActive) return
                emitSttEvent("auritolk-stt-rms", sessionId, JSONObject().put("level", 0.0))

                // Progressive 4-tier fallback for language/offline/client rejections (codes 5, 11, 12, 13, 14, 15)
                val isCompatibilityError =
                    error == SpeechRecognizer.ERROR_CLIENT ||
                        error == 11 || // ERROR_SERVER_DISCONNECTED
                        error == 12 || // ERROR_LANGUAGE_NOT_SUPPORTED
                        error == 13 || // ERROR_LANGUAGE_UNAVAILABLE
                        error == 14 || // ERROR_CANNOT_CHECK_SUPPORT
                        error == 15    // ERROR_CANNOT_LISTEN_TO_DOWNLOAD_EVENTS

                if (isCompatibilityError && sttFallbackTier < TIER_STANDARD_DEFAULT_LOCALE) {
                    sttFallbackTier += 1
                    scheduleRestart(sessionId, 140L)
                    return
                }

                // If strict offline tier fails because the OS offline speech pack isn't downloaded yet,
                // escalate once to standard recognizer compatibility tier before reporting the setup notice.
                if (sttFallbackTier <= TIER_STANDARD_PREFER_OFFLINE && (
                        error == SpeechRecognizer.ERROR_NETWORK ||
                            error == SpeechRecognizer.ERROR_NETWORK_TIMEOUT
                    )
                ) {
                    sttFallbackTier = TIER_STANDARD_COMPAT
                    scheduleRestart(sessionId, 140L)
                    return
                }

                if (sttContinuous && (
                        error == SpeechRecognizer.ERROR_NO_MATCH ||
                            error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT ||
                            error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY
                    )
                ) {
                    scheduleRestart(sessionId, if (error == SpeechRecognizer.ERROR_RECOGNIZER_BUSY) 480L else 300L)
                    return
                }

                if (error == SpeechRecognizer.ERROR_NO_MATCH || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT) {
                    sttActive = false
                    emitSttEvent(
                        "auritolk-stt-error",
                        sessionId,
                        JSONObject()
                            .put("code", "no-speech")
                            .put("message", "No speech detected — tap the button again and speak clearly near the mic.")
                    )
                    emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "idle"))
                    return
                }

                val readable = when (error) {
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ->
                        "Microphone permission is required for live speech."
                    SpeechRecognizer.ERROR_AUDIO ->
                        "Audio capture interrupted — check Bluetooth headset or device microphone."
                    SpeechRecognizer.ERROR_NETWORK, SpeechRecognizer.ERROR_NETWORK_TIMEOUT ->
                        "Offline speech pack not installed in Android Settings (Languages -> Speech -> Offline speech recognition). Connect once or install the language pack."
                    12, 13 ->
                        "This language pack is not yet installed in your phone's Speech Recognition settings. Choose English or install the language under Android Speech settings."
                    else ->
                        "Speech recognizer paused (code $error). Tap again to resume."
                }
                sttActive = false
                emitSttEvent(
                    "auritolk-stt-error",
                    sessionId,
                    JSONObject()
                        .put("code", "error-$error")
                        .put("message", readable)
                )
                emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "idle"))
            }

            override fun onEvent(eventType: Int, params: Bundle?) {}
        })

        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)

            // Only request strict offline preference on Tier 0 and Tier 1
            if (currentTier <= TIER_STANDARD_PREFER_OFFLINE && sttPreferOffline) {
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }

            // Tier 3 omits EXTRA_LANGUAGE completely so OEM recognizers use their native installed language cleanly
            if (currentTier < TIER_STANDARD_DEFAULT_LOCALE) {
                val requested = sttLangBcp47
                if (requested.isNotEmpty() && !requested.equals("auto", ignoreCase = true)) {
                    putExtra(RecognizerIntent.EXTRA_LANGUAGE, requested)
                } else if (currentTier <= TIER_STANDARD_PREFER_OFFLINE) {
                    // Use device locale only when well-formed; otherwise omit so recognizer picks default
                    val defaultTag = Locale.getDefault().toLanguageTag()
                    if (defaultTag.isNotBlank() && defaultTag != "und") {
                        putExtra(RecognizerIntent.EXTRA_LANGUAGE, defaultTag)
                    }
                }
            }
        }

        try {
            recognizer.startListening(intent)
        } catch (e: Exception) {
            if (sttFallbackTier < TIER_STANDARD_DEFAULT_LOCALE) {
                sttFallbackTier += 1
                scheduleRestart(sessionId, 140L)
                return
            }
            sttActive = false
            emitSttEvent(
                "auritolk-stt-error",
                sessionId,
                JSONObject()
                    .put("code", "start-failed")
                    .put("message", e.localizedMessage ?: "Failed to start Android SpeechRecognizer.")
            )
            emitSttEvent("auritolk-stt-state", sessionId, JSONObject().put("state", "idle"))
        }
    }

    private fun scheduleRestart(sessionId: String, delayMs: Long) {
        pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = Runnable {
            pendingRestartRunnable = null
            if (sttActive && !ttsSpeaking && sessionId == activeSttSessionId) {
                beginListeningInternal(sessionId)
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

    private fun startBackgroundServiceInternal(): Boolean {
        // Android 14-16+ strictly requires RECORD_AUDIO before starting a microphone Foreground Service
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return false
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !requestedPostNotificationsOnce &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            requestedPostNotificationsOnce = true
            runOnUiThread {
                try {
                    ActivityCompat.requestPermissions(
                        this,
                        arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                        REQ_POST_NOTIFICATIONS
                    )
                } catch (_: Throwable) {
                    // Non-fatal
                }
            }
        }
        return try {
            pausedForCallOrNotification = false
            val intent = Intent(this, AuriTolkAudioService::class.java).apply {
                action = AuriTolkAudioService.ACTION_START
            }
            ContextCompat.startForegroundService(this, intent)
            audioRouter?.requestSessionAudioFocus()
            true
        } catch (t: Throwable) {
            Log.w(TAG_MAIN, "Foreground service start deferred: ${t.message}")
            false
        }
    }

    private fun stopBackgroundServiceInternal() {
        pausedForCallOrNotification = false
        try {
            if (AuriTolkAudioService.isRunning) {
                val intent = Intent(this, AuriTolkAudioService::class.java).apply {
                    action = AuriTolkAudioService.ACTION_STOP
                }
                startService(intent)
            }
        } catch (_: Throwable) {
            // Ignore
        }
        audioRouter?.resetToNormal()
    }

    private fun handleBackgroundControlAction(action: String) {
        when (action) {
            "pause" -> {
                pausedForCallOrNotification = true
                runOnUiThread {
                    try {
                        tts?.stop()
                    } catch (_: Throwable) {
                        // Ignore
                    }
                    ttsSpeaking = false
                }
                emitJsEvent("auritolk-bg-control", JSONObject().put("action", "pause"))
            }
            "resume" -> {
                pausedForCallOrNotification = false
                emitJsEvent("auritolk-bg-control", JSONObject().put("action", "resume"))
            }
            "stop" -> {
                pausedForCallOrNotification = false
                runOnUiThread {
                    stopSpeechOnMainThread(null, flush = false)
                    try {
                        tts?.stop()
                    } catch (_: Throwable) {
                        // Ignore
                    }
                    ttsSpeaking = false
                    audioRouter?.resetToNormal()
                }
                emitJsEvent("auritolk-bg-control", JSONObject().put("action", "stop"))
            }
        }
    }

    private fun runFgsSelfTest() {
        mainHandler.post {
            val started = startBackgroundServiceInternal()
            mainHandler.postDelayed({
                if (started && AuriTolkAudioService.isRunning) {
                    Log.i(TAG_MAIN, "AURITOLK_FGS_SELFTEST_OK foregroundService=running")
                } else {
                    Log.e(TAG_MAIN, "AURITOLK_FGS_SELFTEST_FAIL started=$started running=${AuriTolkAudioService.isRunning}")
                }
                stopBackgroundServiceInternal()
            }, 1400L)
        }
    }

    private fun handleBackgroundFinalTurn(
        text: String,
        detectedLang: String,
        englishFallback: String
    ) {
        val clean = text.trim()
        if (clean.isEmpty()) return

        val src = detectedLang.trim().lowercase(Locale.ROOT).substringBefore('-').ifBlank { "en" }
        val user = liveUserLang.ifBlank { "en" }
        val partner = livePartnerLang.ifBlank { "auto" }
        val mode = liveSessionMode

        val side: String
        val dst: String
        if (mode == "conversation") {
            if (src == user) {
                side = "you"
                dst = if (partner != "auto") partner else liveLastPartnerLang.ifBlank { user }
            } else {
                side = "partner"
                liveLastPartnerLang = src
                dst = user
            }
        } else {
            side = "partner"
            if (src != user) {
                liveLastPartnerLang = src
            }
            dst = user
        }

        if (src == dst) {
            finishBackgroundTurn(mode, side, src, dst, clean, clean)
            return
        }

        // Instant zero-download offline fallback when translating any of 99 languages -> English
        if (dst == "en" && englishFallback.isNotBlank() && !cachedDownloadedPacksJson.contains("\"$src\"")) {
            finishBackgroundTurn(mode, side, src, dst, clean, englishFallback.trim())
            return
        }

        val mlSrc = normalizeToMlKitLang(src)
        val mlDst = normalizeToMlKitLang(dst)
        if (mlSrc == null || mlDst == null) {
            val fallbackText = if (dst == "en" && englishFallback.isNotBlank()) englishFallback.trim() else clean
            finishBackgroundTurn(mode, side, src, dst, clean, fallbackText)
            return
        }

        try {
            val key = "$mlSrc->$mlDst"
            val translator = translators.getOrPut(key) {
                Translation.getClient(
                    TranslatorOptions.Builder()
                        .setSourceLanguage(mlSrc)
                        .setTargetLanguage(mlDst)
                        .build()
                )
            }
            val conditions = DownloadConditions.Builder().build()
            translator.downloadModelIfNeeded(conditions)
                .addOnSuccessListener {
                    translator.translate(clean)
                        .addOnSuccessListener { translated ->
                            finishBackgroundTurn(mode, side, src, dst, clean, translated.ifBlank { clean })
                        }
                        .addOnFailureListener {
                            val fb = if (dst == "en" && englishFallback.isNotBlank()) englishFallback.trim() else clean
                            finishBackgroundTurn(mode, side, src, dst, clean, fb)
                        }
                }
                .addOnFailureListener {
                    val fb = if (dst == "en" && englishFallback.isNotBlank()) englishFallback.trim() else clean
                    finishBackgroundTurn(mode, side, src, dst, clean, fb)
                }
        } catch (_: Throwable) {
            val fb = if (dst == "en" && englishFallback.isNotBlank()) englishFallback.trim() else clean
            finishBackgroundTurn(mode, side, src, dst, clean, fb)
        }
    }

    private fun finishBackgroundTurn(
        mode: String,
        side: String,
        srcLang: String,
        dstLang: String,
        original: String,
        translated: String
    ) {
        val turn = JSONObject()
            .put("id", UUID.randomUUID().toString())
            .put("timestampMs", System.currentTimeMillis())
            .put("mode", mode)
            .put("side", side)
            .put("sourceLang", srcLang)
            .put("targetLang", dstLang)
            .put("original", original)
            .put("translated", translated)

        while (bufferedBgTurns.size >= 100) {
            bufferedBgTurns.poll()
        }
        bufferedBgTurns.add(turn)

        if (liveSpeakAloud && mode != "text-only" && !pausedForCallOrNotification) {
            speakInternal(translated, isoToBcp47(dstLang), liveTtsRate)
        }
    }

    private fun isoToBcp47(iso: String): String {
        return when (iso.trim().lowercase(Locale.ROOT).substringBefore('-')) {
            "en" -> "en-US"
            "zh" -> "zh-CN"
            "ja" -> "ja-JP"
            "ko" -> "ko-KR"
            "ms" -> "ms-MY"
            "id" -> "id-ID"
            "ta" -> "ta-IN"
            "hi" -> "hi-IN"
            "ar" -> "ar-SA"
            "th" -> "th-TH"
            "vi" -> "vi-VN"
            "tl", "fil" -> "fil-PH"
            "es" -> "es-ES"
            "fr" -> "fr-FR"
            "de" -> "de-DE"
            "pt" -> "pt-BR"
            "ru" -> "ru-RU"
            else -> iso.ifBlank { "en-US" }
        }
    }

    private fun speakInternal(text: String, bcp47: String, rate: Float): Boolean {
        val clean = text.trim()
        if (clean.isEmpty() || !ttsReady) return false
        val engine = tts ?: return false
        val clampedRate = rate.coerceIn(0.7f, 1.5f)
        val utteranceId = "auritolk-${System.currentTimeMillis()}"
        runOnUiThread {
            try {
                ttsSpeaking = true
                pendingRestartRunnable?.let { mainHandler.removeCallbacks(it) }
                pendingRestartRunnable = null
                try {
                    speechRecognizer?.cancel()
                } catch (_: Exception) {
                    // Ignore
                }

                // Refresh active earpiece/headphones/speaker route right before speaking (handles live BT connect/disconnect)
                audioRouter?.let { router ->
                    val current = router.getStatusJson().optString("requestedRoute", "speaker")
                    router.applyRoute(current, engine)
                }

                val locale = Locale.forLanguageTag(if (bcp47.isBlank()) "en-US" else bcp47)
                val langRes = engine.setLanguage(locale)
                if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                    engine.setLanguage(Locale.US)
                }
                engine.setSpeechRate(clampedRate)
                engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, utteranceId)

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

    inner class AuriTolkAndroidBridge {
        @JavascriptInterface
        fun setSpeechTargetLanguage(targetLang: String) {
            sttTargetLangHint = targetLang.trim().ifBlank { "en" }
        }

        @JavascriptInterface
        fun getSpeechEngineInfo(): String {
            return if (whisperEngine?.isAvailable() == true) {
                "whisper-on-device"
            } else {
                "android-speech-recognizer"
            }
        }

        @JavascriptInterface
        fun startSpeechRecognition(
            sessionId: String,
            langBcp47: String,
            continuous: Boolean,
            preferOffline: Boolean
        ): Boolean {
            val safeId = sessionId.ifBlank { "stt-${System.currentTimeMillis()}" }
            runOnUiThread {
                startSpeechOnMainThread(safeId, langBcp47, continuous, preferOffline, sttTargetLangHint)
            }
            return true
        }

        @JavascriptInterface
        fun finishSpeechRecognition(sessionId: String) {
            runOnUiThread {
                stopSpeechOnMainThread(sessionId.ifBlank { null }, flush = true)
            }
        }

        @JavascriptInterface
        fun stopSpeechRecognition(sessionId: String) {
            runOnUiThread {
                stopSpeechOnMainThread(sessionId.ifBlank { null }, flush = false)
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
            try {
                File(filesDir, "models").deleteRecursively()
            } catch (_: Throwable) {
                // Ignore
            }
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
            return speakInternal(text, bcp47, rate)
        }

        @JavascriptInterface
        fun setLiveSessionConfig(
            mode: String,
            userLang: String,
            partnerLang: String,
            ttsRate: Float,
            speakAloud: Boolean
        ) {
            liveSessionMode = mode.trim().lowercase(Locale.ROOT).ifBlank { "conversation" }
            liveUserLang = userLang.trim().lowercase(Locale.ROOT).substringBefore('-').ifBlank { "en" }
            livePartnerLang = partnerLang.trim().lowercase(Locale.ROOT).substringBefore('-').ifBlank { "auto" }
            liveTtsRate = ttsRate.coerceIn(0.7f, 1.5f)
            liveSpeakAloud = speakAloud
        }

        @JavascriptInterface
        fun setAudioOutputRoute(route: String): String {
            val status = audioRouter?.applyRoute(route, tts)
                ?: JSONObject()
                    .put("requestedRoute", route)
                    .put("activeRoute", "speaker")
                    .put("headphonesConnected", false)
            emitJsEvent("auritolk-audio-route", status)
            return status.toString()
        }

        @JavascriptInterface
        fun getAudioOutputStatus(): String {
            return (audioRouter?.getStatusJson()
                ?: JSONObject()
                    .put("requestedRoute", "speaker")
                    .put("activeRoute", "speaker")
                    .put("headphonesConnected", false)).toString()
        }

        @JavascriptInterface
        fun startBackgroundAudioService(): Boolean {
            return startBackgroundServiceInternal()
        }

        @JavascriptInterface
        fun stopBackgroundAudioService(): Boolean {
            stopBackgroundServiceInternal()
            return true
        }

        @JavascriptInterface
        fun isBackgroundAudioServiceRunning(): Boolean {
            return AuriTolkAudioService.isRunning
        }

        @JavascriptInterface
        fun consumeBufferedBackgroundTurns(): String {
            val arr = JSONArray()
            while (true) {
                val item = bufferedBgTurns.poll() ?: break
                arr.put(item)
            }
            return arr.toString()
        }

        @JavascriptInterface
        fun hasCameraPermission(): Boolean {
            return ContextCompat.checkSelfPermission(
                this@MainActivity,
                Manifest.permission.CAMERA
            ) == PackageManager.PERMISSION_GRANTED
        }

        @JavascriptInterface
        fun requestCameraPermission(): Boolean {
            if (hasCameraPermission()) {
                emitJsEvent("auritolk-camera-permission", JSONObject().put("granted", true))
                return true
            }
            runOnUiThread {
                ActivityCompat.requestPermissions(
                    this@MainActivity,
                    arrayOf(Manifest.permission.CAMERA),
                    REQ_CAMERA
                )
            }
            return false
        }

        @JavascriptInterface
        fun recognizeImageText(reqId: String, base64Image: String, scriptHint: String): Boolean {
            val engine = ocrEngine ?: return false
            engine.recognizeBase64Image(reqId, base64Image, scriptHint) { payload ->
                emitJsEvent("auritolk-ocr-result", payload)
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
        fun printCurrentPage(jobName: String): Boolean {
            val wv = appWebView ?: return false
            val safeJob = jobName.replace(Regex("[^a-zA-Z0-9 ._-]"), "").trim().ifBlank { "AuriTolk Summary" }
            runOnUiThread {
                try {
                    val printManager = getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return@runOnUiThread
                    val adapter = wv.createPrintDocumentAdapter(safeJob)
                    printManager.print(safeJob, adapter, PrintAttributes.Builder().build())
                } catch (_: Throwable) {
                    // Ignore print edge cases on restricted OEM devices
                }
            }
            return true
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
