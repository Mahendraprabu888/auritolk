package com.auritolk.app

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.speech.tts.TextToSpeech
import org.json.JSONObject

/**
 * Android 14-16+ (API 34-36+, backward-compatible to API 24) Audio Routing & Call-Focus Manager.
 *
 * Supports:
 * - Listening Mode (`auto-private` / `earpiece` / `headphones`):
 *   * Automatically detects Bluetooth A2DP/SCO, BLE LE Audio headsets, Wired/USB Headphones ->
 *     plays high-fidelity USAGE_MEDIA TTS directly into connected headphones.
 *   * When no headphones are connected -> switches AudioManager to MODE_IN_COMMUNICATION +
 *     API 31+ setCommunicationDevice(TYPE_BUILTIN_EARPIECE) + TTS USAGE_VOICE_COMMUNICATION
 *     so the user can hold the phone to their ear like a phone call!
 * - Conversation Mode (`speaker`):
 *   * Clears communication device, resets MODE_NORMAL, plays translated speech aloud through
 *     the phone's loudspeaker with Anti-Echo Gate protection.
 * - Incoming Phone Call Safety:
 *   * Listens for AudioFocus transient loss so live translation pauses cleanly during calls.
 */
class AuriTolkAudioRouter(
    context: Context,
    private val onCallFocusChanged: (pausedForCall: Boolean) -> Unit
) {
    private val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
    private var focusRequest: AudioFocusRequest? = null
    @Volatile
    private var requestedRoute: String = "speaker" // "auto-private" | "earpiece" | "headphones" | "speaker"
    @Volatile
    private var activeActualRoute: String = "speaker"

    private val focusListener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS,
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT -> onCallFocusChanged(true)
            AudioManager.AUDIOFOCUS_GAIN -> onCallFocusChanged(false)
        }
    }

    fun hasConnectedHeadphones(): Boolean {
        val am = audioManager ?: return false
        return try {
            val outputs = am.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
            outputs.any { device ->
                when (device.type) {
                    AudioDeviceInfo.TYPE_WIRED_HEADSET,
                    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
                    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
                    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
                    AudioDeviceInfo.TYPE_USB_HEADSET -> true
                    else -> {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            device.type == AudioDeviceInfo.TYPE_BLE_HEADSET ||
                                device.type == AudioDeviceInfo.TYPE_BLE_SPEAKER
                        } else {
                            false
                        }
                    }
                }
            }
        } catch (_: Throwable) {
            false
        }
    }

    fun applyRoute(route: String, tts: TextToSpeech?): JSONObject {
        val clean = when (route.trim().lowercase()) {
            "auto-private", "earpiece", "headphones", "speaker" -> route.trim().lowercase()
            else -> "speaker"
        }
        requestedRoute = clean

        val headphonesConnected = hasConnectedHeadphones()
        val effectiveRoute = when (clean) {
            "auto-private" -> if (headphonesConnected) "headphones" else "earpiece"
            "headphones" -> if (headphonesConnected) "headphones" else "earpiece"
            "earpiece" -> "earpiece"
            else -> "speaker"
        }
        activeActualRoute = effectiveRoute

        val am = audioManager
        if (am != null) {
            try {
                if (effectiveRoute == "earpiece") {
                    am.mode = AudioManager.MODE_IN_COMMUNICATION
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        val earpiece = am.availableCommunicationDevices.firstOrNull {
                            it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE
                        }
                        if (earpiece != null) {
                            am.setCommunicationDevice(earpiece)
                        }
                    } else {
                        @Suppress("DEPRECATION")
                        am.isSpeakerphoneOn = false
                    }
                } else {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                        am.clearCommunicationDevice()
                    } else {
                        @Suppress("DEPRECATION")
                        am.isSpeakerphoneOn = (effectiveRoute == "speaker")
                    }
                    am.mode = AudioManager.MODE_NORMAL
                }
            } catch (_: Throwable) {
                // Non-fatal on restricted OEM builds or tablets without a phone earpiece
            }
        }

        if (tts != null) {
            try {
                val attrs = if (effectiveRoute == "earpiece") {
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                } else {
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build()
                }
                tts.setAudioAttributes(attrs)
            } catch (_: Throwable) {
                // Ignore
            }
        }

        return getStatusJson()
    }

    fun requestSessionAudioFocus() {
        val am = audioManager ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val usage = if (activeActualRoute == "earpiece") {
                    AudioAttributes.USAGE_VOICE_COMMUNICATION
                } else {
                    AudioAttributes.USAGE_MEDIA
                }
                val attrs = AudioAttributes.Builder()
                    .setUsage(usage)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
                val req = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(focusListener)
                    .build()
                focusRequest = req
                am.requestAudioFocus(req)
            } else {
                @Suppress("DEPRECATION")
                am.requestAudioFocus(
                    focusListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                )
            }
        } catch (_: Throwable) {
            // Ignore
        }
    }

    fun resetToNormal() {
        val am = audioManager ?: return
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                focusRequest?.let { am.abandonAudioFocusRequest(it) }
                focusRequest = null
            } else {
                @Suppress("DEPRECATION")
                am.abandonAudioFocus(focusListener)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                am.clearCommunicationDevice()
            } else {
                @Suppress("DEPRECATION")
                am.isSpeakerphoneOn = false
            }
            am.mode = AudioManager.MODE_NORMAL
        } catch (_: Throwable) {
            // Ignore
        }
    }

    fun getStatusJson(): JSONObject {
        val headphones = hasConnectedHeadphones()
        val effective = when (requestedRoute) {
            "auto-private", "headphones" -> if (headphones) "headphones" else "earpiece"
            else -> requestedRoute
        }
        activeActualRoute = effective
        return JSONObject()
            .put("requestedRoute", requestedRoute)
            .put("activeRoute", effective)
            .put("headphonesConnected", headphones)
    }
}
