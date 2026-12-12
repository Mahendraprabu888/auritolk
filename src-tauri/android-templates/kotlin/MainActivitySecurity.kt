package com.auritolk.app

import android.app.Activity
import android.content.ClipData
import android.content.ClipDescription
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.PersistableBundle
import android.view.WindowManager

/**
 * Enforces Android anti-snooping protections:
 * - FLAG_SECURE blocks screenshots, screen recorders, and blanks Recent Apps thumbnails.
 * - Concealed clipboard marks copied summaries sensitive on Android 13+ so clipboard sniffers ignore them.
 */
object MainActivitySecurity {

    fun setAntiCaptureEnabled(activity: Activity, enabled: Boolean) {
        activity.runOnUiThread {
            if (enabled) {
                activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
            } else {
                activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
        }
    }

    fun copyConcealedText(context: Context, label: String, sensitiveText: String) {
        val clipboard = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        val clip = ClipData.newPlainText(label, sensitiveText)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            clip.description.extras = PersistableBundle().apply {
                putBoolean(ClipDescription.EXTRA_IS_SENSITIVE, true)
            }
        }
        clipboard.setPrimaryClip(clip)
    }

    fun extractWidgetQuickAction(intent: Intent?): String? {
        val quickExtra = intent?.getStringExtra("auritolk_quick_action")
        if (!quickExtra.isNullOrBlank()) return quickExtra
        return intent?.data?.getQueryParameter("quick")
    }
}
