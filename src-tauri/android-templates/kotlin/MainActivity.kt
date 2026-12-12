package com.auritolk.app

import android.content.Intent
import android.os.Bundle
import android.speech.tts.TextToSpeech
import android.util.Base64
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.core.content.FileProvider
import java.io.File
import java.util.Locale

/**
 * Custom Tauri v2 Android MainActivity for AuriTolk:
 * - Preserves wry's native RustWebChromeClient (which handles RECORD_AUDIO + MODIFY_AUDIO_SETTINGS).
 * - Activates FLAG_SECURE anti-capture protection on startup.
 * - Exposes a strictly scoped JS bridge (`window.__AURITOLK_ANDROID__`) for:
 *   1) 100% offline Android TextToSpeech (Voice Interpreter & Earbud Dubbing)
 *   2) Non-breaking FileProvider Native Share Sheet (.docx/.pdf/.csv/.md/.txt/.srt/.vtt)
 *   3) Android 13+ concealed clipboard (`EXTRA_IS_SENSITIVE`)
 *   4) Live FLAG_SECURE toggle
 * - Forwards Android Home Screen Widget quick-launch intents to the React UI.
 */
class MainActivity : TauriActivity(), TextToSpeech.OnInitListener {
    private var appWebView: WebView? = null
    private var tts: TextToSpeech? = null
    @Volatile
    private var ttsReady: Boolean = false
    private var pendingQuickAction: String? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        MainActivitySecurity.setAntiCaptureEnabled(this, true)
        tts = TextToSpeech(this, this)
        pendingQuickAction = MainActivitySecurity.extractWidgetQuickAction(intent)
    }

    override fun onInit(status: Int) {
        ttsReady = (status == TextToSpeech.SUCCESS)
    }

    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        appWebView = webView
        webView.settings.mediaPlaybackRequiresUserGesture = false
        webView.addJavascriptInterface(AuriTolkAndroidBridge(), "__AURITOLK_ANDROID__")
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

    override fun onDestroy() {
        tts?.stop()
        tts?.shutdown()
        tts = null
        ttsReady = false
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

    inner class AuriTolkAndroidBridge {
        @JavascriptInterface
        fun speak(text: String, bcp47: String, rate: Float): Boolean {
            val clean = text.trim()
            if (clean.isEmpty() || !ttsReady) return false
            val engine = tts ?: return false
            val clampedRate = rate.coerceIn(0.7f, 1.5f)
            runOnUiThread {
                try {
                    val locale = Locale.forLanguageTag(if (bcp47.isBlank()) "en-US" else bcp47)
                    val langRes = engine.setLanguage(locale)
                    if (langRes == TextToSpeech.LANG_MISSING_DATA || langRes == TextToSpeech.LANG_NOT_SUPPORTED) {
                        engine.setLanguage(Locale.US)
                    }
                    engine.setSpeechRate(clampedRate)
                    engine.speak(clean, TextToSpeech.QUEUE_FLUSH, null, "auritolk-${System.currentTimeMillis()}")
                } catch (_: Exception) {
                    // Graceful offline fallback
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
                // Keep share cache clean of stale temp exports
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
