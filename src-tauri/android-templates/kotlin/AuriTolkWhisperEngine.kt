package com.auritolk.app

import android.annotation.SuppressLint
import android.content.Context
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Log
import java.io.File
import java.util.Locale
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.min
import kotlin.math.sqrt

/**
 * 100% self-contained on-device Android speech capture & 99-language Auto-Detect transcription engine.
 * Uses Android's direct AudioRecord (16 kHz mono PCM) + embedded whisper.cpp (ggml-tiny-q5_1.bin)
 * with adaptive energy Voice Activity Detection (VAD), eliminating ALL external Google/OEM
 * RecognitionService dependencies (zero code 9 / code 12 failures on Honor, Huawei, Samsung, Xiaomi).
 */
class AuriTolkWhisperEngine(
    private val appContext: Context,
    private val callbacks: Callbacks
) {
    interface Callbacks {
        fun isTtsSpeaking(): Boolean
        fun hasLocalMlKitPack(isoLang: String): Boolean
        fun onState(sessionId: String, state: String)
        fun onRms(sessionId: String, level: Double)
        fun onPartial(sessionId: String, text: String)
        fun onFinal(sessionId: String, text: String, detectedLang: String, englishFallback: String)
        fun onError(sessionId: String, code: String, message: String)
    }

    companion object {
        private const val TAG = "AuriTolkWhisper"
        private const val SAMPLE_RATE = 16000
        private const val FRAME_SAMPLES = 1600 // 100 ms per frame
        private const val PRE_ROLL_FRAMES = 5  // 500 ms pre-roll so initial syllables are never clipped
        private const val BUNDLED_ASSET_PATH = "models/ggml-tiny-q5_1.bin"
        private const val DOWNLOADED_BASE_FILE = "models/ggml-base-q5_1.bin"
        private const val MIN_SPEECH_FRAMES_SINGLE = 3
        private const val MIN_SPEECH_FRAMES_CONTINUOUS = 4
        private const val SILENCE_END_FRAMES_SINGLE = 11      // ~1.1 s natural pause
        private const val SILENCE_END_FRAMES_CONTINUOUS = 10  // ~1.0 s phrase boundary
        private const val MAX_UTTERANCE_FRAMES_SINGLE = 140   // 14 s max turn
        private const val MAX_UTTERANCE_FRAMES_CONTINUOUS = 70 // 7 s streaming window
        private const val NO_SPEECH_TIMEOUT_FRAMES = 95       // 9.5 s idle timeout for single turn
        private const val MAX_PENDING_CHUNKS = 2

        private val NON_SPEECH_REGEX = Regex(
            """(\[[^\]]*]|\([^)]*\)|♪|♫)+"""
        )
    }

    private val modelLock = Any()
    @Volatile
    private var whisperCtxPtr: Long = 0L

    private val whisperExecutor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "AuriTolk-Whisper").apply { isDaemon = true }
    }

    private val sessionLock = Any()
    @Volatile
    private var activeSessionId: String = ""
    @Volatile
    private var stopRequested: Boolean = false
    @Volatile
    private var flushOnStop: Boolean = false
    private var audioThread: Thread? = null
    private val pendingChunks = AtomicInteger(0)
    private val released = AtomicBoolean(false)

    fun isAvailable(): Boolean {
        if (!AuriTolkWhisperNative.libraryLoaded) return false
        if (whisperCtxPtr != 0L) return true
        val downloaded = File(appContext.filesDir, DOWNLOADED_BASE_FILE)
        if (downloaded.exists() && downloaded.length() > 1_000_000L) return true
        return try {
            appContext.assets.open(BUNDLED_ASSET_PATH).use { true }
        } catch (_: Throwable) {
            false
        }
    }

    fun getInfo(): String {
        val loaded = whisperCtxPtr != 0L
        val available = isAvailable()
        val sysInfo = if (AuriTolkWhisperNative.libraryLoaded) {
            try {
                String(AuriTolkWhisperNative.getSystemInfoUtf8(), Charsets.UTF_8).trim()
            } catch (_: Throwable) {
                "whisper.cpp"
            }
        } else {
            AuriTolkWhisperNative.loadError ?: "unavailable"
        }
        return "available=$available loaded=$loaded model=ggml-tiny-q5_1 info=$sysInfo"
    }

    fun prewarmAsync() {
        if (released.get() || !isAvailable()) return
        whisperExecutor.execute {
            if (!released.get()) {
                ensureModelLoaded()
            }
        }
    }

    private fun ensureModelLoaded(): Long {
        if (released.get() || !AuriTolkWhisperNative.libraryLoaded) return 0L
        if (whisperCtxPtr != 0L) return whisperCtxPtr
        synchronized(modelLock) {
            if (released.get()) return 0L
            if (whisperCtxPtr != 0L) return whisperCtxPtr

            val downloaded = File(appContext.filesDir, DOWNLOADED_BASE_FILE)
            if (downloaded.exists() && downloaded.length() > 1_000_000L) {
                val ptr = try {
                    AuriTolkWhisperNative.initFromFile(downloaded.absolutePath)
                } catch (t: Throwable) {
                    Log.w(TAG, "Failed loading downloaded base model: ${t.message}")
                    0L
                }
                if (ptr != 0L) {
                    whisperCtxPtr = ptr
                    return ptr
                }
            }

            val ptr = try {
                AuriTolkWhisperNative.initFromAsset(appContext.assets, BUNDLED_ASSET_PATH)
            } catch (t: Throwable) {
                Log.e(TAG, "Failed loading bundled Whisper model: ${t.message}")
                0L
            }
            if (ptr != 0L) {
                whisperCtxPtr = ptr
            }
            return ptr
        }
    }

    fun runSelfTest(): String {
        if (!AuriTolkWhisperNative.libraryLoaded) {
            val err = "FAIL:lib_not_loaded:${AuriTolkWhisperNative.loadError}"
            Log.e(TAG, "AURITOLK_WHISPER_SELFTEST_FAIL $err")
            return err
        }
        val ptr = ensureModelLoaded()
        if (ptr == 0L) {
            val err = "FAIL:model_init_failed"
            Log.e(TAG, "AURITOLK_WHISPER_SELFTEST_FAIL $err")
            return err
        }
        return try {
            // 1.0 second of low-amplitude synthetic 16 kHz PCM verifies full native C++ decode path cleanly
            val testAudio = FloatArray(SAMPLE_RATE) { idx ->
                (kotlin.math.sin(idx * 0.05) * 0.002).toFloat()
            }
            val rawBytes = AuriTolkWhisperNative.transcribeUtf8(ptr, 2, "auto", false, testAudio)
            val decoded = String(rawBytes, Charsets.UTF_8)
            val lang = decoded.substringBefore('\n').ifBlank { "en" }
            val sys = String(AuriTolkWhisperNative.getSystemInfoUtf8(), Charsets.UTF_8).trim()
            val msg = "AURITOLK_WHISPER_SELFTEST_OK lang=$lang sys=$sys"
            Log.i(TAG, msg)
            msg
        } catch (t: Throwable) {
            val err = "FAIL:exception:${t.javaClass.simpleName}:${t.message}"
            Log.e(TAG, "AURITOLK_WHISPER_SELFTEST_FAIL $err")
            err
        }
    }

    fun startSession(
        sessionId: String,
        langBcp47: String,
        continuous: Boolean,
        targetLangHint: String
    ): Boolean {
        if (released.get() || !isAvailable()) return false

        stopSessionInternal(expectedSessionId = null, flush = false, emitIdle = false)

        val whisperLang = normalizeWhisperLanguage(langBcp47)
        val cleanTarget = normalizeWhisperLanguage(targetLangHint)

        synchronized(sessionLock) {
            activeSessionId = sessionId
            stopRequested = false
            flushOnStop = false
            val worker = Thread({
                captureLoop(sessionId, whisperLang, continuous, cleanTarget)
            }, "AuriTolk-AudioCapture-$sessionId").apply {
                isDaemon = true
                priority = Thread.NORM_PRIORITY + 1
            }
            audioThread = worker
            worker.start()
        }
        return true
    }

    fun stopSession(expectedSessionId: String?, flush: Boolean) {
        stopSessionInternal(expectedSessionId, flush, emitIdle = !flush)
    }

    private fun stopSessionInternal(expectedSessionId: String?, flush: Boolean, emitIdle: Boolean) {
        val threadToJoin: Thread?
        val stoppedId: String
        synchronized(sessionLock) {
            if (!expectedSessionId.isNullOrBlank() && expectedSessionId != activeSessionId) {
                return
            }
            stoppedId = activeSessionId
            flushOnStop = flush
            stopRequested = true
            if (!flush) {
                activeSessionId = ""
            }
            threadToJoin = audioThread
        }
        if (threadToJoin != null && Thread.currentThread() !== threadToJoin) {
            try {
                threadToJoin.join(450L)
            } catch (_: InterruptedException) {
                // Ignore
            }
        }
        if (emitIdle && stoppedId.isNotEmpty() && !expectedSessionId.isNullOrBlank()) {
            callbacks.onRms(stoppedId, 0.0)
            callbacks.onState(stoppedId, "idle")
        }
    }

    fun release() {
        if (!released.compareAndSet(false, true)) return
        stopSessionInternal(expectedSessionId = null, flush = false, emitIdle = false)
        whisperExecutor.execute {
            synchronized(modelLock) {
                if (whisperCtxPtr != 0L) {
                    try {
                        AuriTolkWhisperNative.freeContext(whisperCtxPtr)
                    } catch (_: Throwable) {
                        // Ignore cleanup errors
                    }
                    whisperCtxPtr = 0L
                }
            }
        }
        whisperExecutor.shutdown()
    }

    @SuppressLint("MissingPermission")
    private fun createAudioRecord(): AudioRecord? {
        val minBuf = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT
        )
        if (minBuf <= 0) return null
        val bufferBytes = maxOf(minBuf * 2, FRAME_SAMPLES * 2 * 4)

        val sources = intArrayOf(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC,
            MediaRecorder.AudioSource.VOICE_COMMUNICATION,
            MediaRecorder.AudioSource.DEFAULT
        )
        for (source in sources) {
            try {
                val rec = AudioRecord(
                    source,
                    SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    bufferBytes
                )
                if (rec.state == AudioRecord.STATE_INITIALIZED) {
                    return rec
                }
                rec.release()
            } catch (_: Throwable) {
                // Try next audio source
            }
        }
        return null
    }

    private fun captureLoop(
        sessionId: String,
        whisperLang: String,
        continuous: Boolean,
        targetLangHint: String
    ) {
        val recorder = createAudioRecord()
        if (recorder == null) {
            if (activeSessionId == sessionId) {
                activeSessionId = ""
                callbacks.onError(
                    sessionId,
                    "audio-init-failed",
                    "Microphone could not be opened — close any app holding the mic and try again."
                )
                callbacks.onState(sessionId, "idle")
            }
            return
        }

        // Start warming model immediately if not loaded yet
        if (whisperCtxPtr == 0L) {
            callbacks.onPartial(sessionId, "Loading on-device Whisper AI...")
            prewarmAsync()
        }

        val pcmShort = ShortArray(FRAME_SAMPLES)
        val preRoll = ArrayDeque<FloatArray>(PRE_ROLL_FRAMES + 1)
        val utterance = ArrayList<Float>(SAMPLE_RATE * 6)

        var noiseFloor = 0.008f
        var speechDetected = false
        var speechFrames = 0
        var silenceFrames = 0
        var totalFrames = 0
        var utteranceFrames = 0
        var nonZeroSamples = 0L
        var peakRms = 0f
        var lastPartialEmitFrame = -10
        var dispatchedFinal = false

        try {
            recorder.startRecording()
            callbacks.onState(sessionId, "listening")
            if (whisperCtxPtr != 0L) {
                callbacks.onPartial(sessionId, "")
            }

            while (!stopRequested && activeSessionId == sessionId) {
                val readCount = recorder.read(pcmShort, 0, FRAME_SAMPLES)
                if (readCount <= 0) {
                    if (readCount == AudioRecord.ERROR_INVALID_OPERATION ||
                        readCount == AudioRecord.ERROR_BAD_VALUE
                    ) {
                        break
                    }
                    continue
                }

                // Pause & reset buffer cleanly while TTS speaks (Anti-Echo Gate)
                if (callbacks.isTtsSpeaking()) {
                    callbacks.onRms(sessionId, 0.0)
                    preRoll.clear()
                    utterance.clear()
                    speechDetected = false
                    speechFrames = 0
                    silenceFrames = 0
                    utteranceFrames = 0
                    continue
                }

                val frameFloat = FloatArray(readCount)
                var sumSq = 0.0
                for (i in 0 until readCount) {
                    val s = pcmShort[i]
                    if (s.toInt() != 0) nonZeroSamples += 1L
                    val f = s / 32768.0f
                    frameFloat[i] = f
                    sumSq += (f * f).toDouble()
                }
                val rms = sqrt(sumSq / readCount).toFloat()
                if (rms > peakRms) peakRms = rms
                totalFrames += 1

                val visualLevel = min(1.0, (rms * 7.5).coerceIn(0.0, 1.0))
                callbacks.onRms(sessionId, visualLevel)

                val speechThreshold = maxOf(0.014f, noiseFloor * 2.2f)
                val isVoiceFrame = rms >= speechThreshold

                if (!speechDetected) {
                    noiseFloor = (noiseFloor * 0.90f + rms * 0.10f).coerceIn(0.004f, 0.032f)
                    preRoll.addLast(frameFloat)
                    while (preRoll.size > PRE_ROLL_FRAMES) {
                        preRoll.removeFirst()
                    }
                    if (isVoiceFrame) {
                        speechDetected = true
                        speechFrames = 1
                        silenceFrames = 0
                        utteranceFrames = 0
                        utterance.clear()
                        for (pr in preRoll) {
                            for (sample in pr) utterance.add(sample)
                            utteranceFrames += 1
                        }
                        preRoll.clear()
                        callbacks.onPartial(sessionId, "Capturing voice...")
                        lastPartialEmitFrame = totalFrames
                    } else if (!continuous && totalFrames >= NO_SPEECH_TIMEOUT_FRAMES) {
                        activeSessionId = ""
                        callbacks.onRms(sessionId, 0.0)
                        val msg = if (nonZeroSamples == 0L) {
                            "No microphone audio detected — check if a screen recorder or other app is holding the mic, then tap again."
                        } else {
                            "No speech detected — tap again and speak clearly near the mic."
                        }
                        callbacks.onError(sessionId, "no-speech", msg)
                        callbacks.onState(sessionId, "idle")
                        return
                    }
                } else {
                    for (sample in frameFloat) utterance.add(sample)
                    utteranceFrames += 1
                    if (isVoiceFrame) {
                        speechFrames += 1
                        silenceFrames = 0
                    } else {
                        silenceFrames += 1
                    }

                    if (totalFrames - lastPartialEmitFrame >= 5) {
                        val secs = String.format(Locale.US, "%.1f", utterance.size / SAMPLE_RATE.toFloat())
                        callbacks.onPartial(sessionId, "Capturing voice (${secs}s)...")
                        lastPartialEmitFrame = totalFrames
                    }

                    val minSpeech = if (continuous) MIN_SPEECH_FRAMES_CONTINUOUS else MIN_SPEECH_FRAMES_SINGLE
                    val silenceEnd = if (continuous) SILENCE_END_FRAMES_CONTINUOUS else SILENCE_END_FRAMES_SINGLE
                    val maxFrames = if (continuous) MAX_UTTERANCE_FRAMES_CONTINUOUS else MAX_UTTERANCE_FRAMES_SINGLE

                    val hitPause = speechFrames >= minSpeech && silenceFrames >= silenceEnd
                    val hitMaxWindow = speechFrames >= minSpeech && utteranceFrames >= maxFrames

                    if (hitPause || hitMaxWindow) {
                        val chunk = utterance.toFloatArray()
                        utterance.clear()
                        speechDetected = false
                        speechFrames = 0
                        silenceFrames = 0
                        utteranceFrames = 0

                        if (continuous) {
                            dispatchDecode(
                                sessionId = sessionId,
                                samples = chunk,
                                whisperLang = whisperLang,
                                targetLangHint = targetLangHint,
                                finishSessionAfter = false
                            )
                        } else {
                            dispatchedFinal = true
                            dispatchDecode(
                                sessionId = sessionId,
                                samples = chunk,
                                whisperLang = whisperLang,
                                targetLangHint = targetLangHint,
                                finishSessionAfter = true
                            )
                            break
                        }
                    }
                }
            }

            // If user tapped "Stop Listening" while speech was already captured, flush & transcribe it cleanly!
            if (!dispatchedFinal && flushOnStop && activeSessionId == sessionId) {
                if (speechDetected && speechFrames >= MIN_SPEECH_FRAMES_SINGLE && utterance.size >= SAMPLE_RATE / 3) {
                    val chunk = utterance.toFloatArray()
                    dispatchedFinal = true
                    dispatchDecode(
                        sessionId = sessionId,
                        samples = chunk,
                        whisperLang = whisperLang,
                        targetLangHint = targetLangHint,
                        finishSessionAfter = true
                    )
                } else {
                    activeSessionId = ""
                    callbacks.onPartial(sessionId, "")
                    callbacks.onRms(sessionId, 0.0)
                    callbacks.onState(sessionId, "idle")
                }
            }
        } catch (t: Throwable) {
            Log.e(TAG, "AudioRecord capture error: ${t.message}")
            if (activeSessionId == sessionId) {
                activeSessionId = ""
                callbacks.onError(
                    sessionId,
                    "audio-capture-error",
                    "Audio capture interrupted — check Bluetooth headset or device microphone."
                )
                callbacks.onState(sessionId, "idle")
            }
        } finally {
            try {
                if (recorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    recorder.stop()
                }
            } catch (_: Throwable) {
                // Ignore
            }
            try {
                recorder.release()
            } catch (_: Throwable) {
                // Ignore
            }
            callbacks.onRms(sessionId, 0.0)
        }
    }

    private fun dispatchDecode(
        sessionId: String,
        samples: FloatArray,
        whisperLang: String,
        targetLangHint: String,
        finishSessionAfter: Boolean
    ) {
        if (!finishSessionAfter && pendingChunks.get() >= MAX_PENDING_CHUNKS) {
            return
        }
        pendingChunks.incrementAndGet()
        callbacks.onPartial(sessionId, "Transcribing on-device...")
        whisperExecutor.execute {
            try {
                if (released.get() || activeSessionId != sessionId) return@execute
                val ctxPtr = ensureModelLoaded()
                if (ctxPtr == 0L) {
                    if (finishSessionAfter && activeSessionId == sessionId) {
                        activeSessionId = ""
                        callbacks.onError(
                            sessionId,
                            "whisper-init-failed",
                            "On-device Whisper AI model could not be initialized on this device."
                        )
                        callbacks.onState(sessionId, "idle")
                    }
                    return@execute
                }

                val threads = Runtime.getRuntime().availableProcessors().coerceIn(2, 4)
                val rawBytes = AuriTolkWhisperNative.transcribeUtf8(
                    ctxPtr,
                    threads,
                    whisperLang,
                    false,
                    samples
                )
                if (activeSessionId != sessionId) return@execute

                val parsed = parseNativeOutput(rawBytes)
                val detectedLang = parsed.first
                val cleanText = cleanTranscript(parsed.second)

                if (cleanText.isNotEmpty()) {
                    var englishFallback = ""
                    // Zero-download 100% offline 99-language -> English safety net when ML Kit pack isn't cached yet
                    if (targetLangHint == "en" &&
                        detectedLang != "en" &&
                        !callbacks.hasLocalMlKitPack(detectedLang)
                    ) {
                        try {
                            val enBytes = AuriTolkWhisperNative.transcribeUtf8(
                                ctxPtr,
                                threads,
                                detectedLang,
                                true,
                                samples
                            )
                            englishFallback = cleanTranscript(parseNativeOutput(enBytes).second)
                        } catch (_: Throwable) {
                            englishFallback = ""
                        }
                    }

                    if (activeSessionId == sessionId) {
                        callbacks.onPartial(sessionId, "")
                        callbacks.onFinal(sessionId, cleanText, detectedLang, englishFallback)
                    }
                } else if (finishSessionAfter && activeSessionId == sessionId) {
                    callbacks.onPartial(sessionId, "")
                    callbacks.onError(
                        sessionId,
                        "no-speech",
                        "No clear speech detected — tap again and speak closer to the microphone."
                    )
                }

                if (finishSessionAfter && activeSessionId == sessionId) {
                    activeSessionId = ""
                    callbacks.onState(sessionId, "idle")
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Whisper decode error: ${t.message}")
                if (finishSessionAfter && activeSessionId == sessionId) {
                    activeSessionId = ""
                    callbacks.onError(
                        sessionId,
                        "whisper-decode-failed",
                        "On-device transcription interrupted — tap again to retry."
                    )
                    callbacks.onState(sessionId, "idle")
                }
            } finally {
                pendingChunks.decrementAndGet()
            }
        }
    }

    private fun parseNativeOutput(bytes: ByteArray): Pair<String, String> {
        val raw = String(bytes, Charsets.UTF_8)
        val nl = raw.indexOf('\n')
        if (nl < 0) return Pair("en", raw.trim())
        val lang = raw.substring(0, nl).trim().lowercase(Locale.ROOT).ifBlank { "en" }
        val text = raw.substring(nl + 1).trim()
        return Pair(lang, text)
    }

    private fun cleanTranscript(raw: String): String {
        val stripped = NON_SPEECH_REGEX.replace(raw, " ")
            .replace(Regex("\\s+"), " ")
            .trim()
        // Ignore single punctuation leftovers after removing non-speech tags
        if (stripped.length <= 1 && !stripped.any { it.isLetterOrDigit() }) {
            return ""
        }
        return stripped
    }

    private fun normalizeWhisperLanguage(rawCode: String): String {
        val clean = rawCode.trim().lowercase(Locale.ROOT)
        if (clean.isEmpty() || clean == "auto" || clean == "und") return "auto"
        val base = clean.substringBefore('-').substringBefore('_')
        return when (base) {
            "fil" -> "tl"
            "nb" -> "no"
            "iw" -> "he"
            "cmn", "yue" -> "zh"
            else -> base
        }
    }
}
