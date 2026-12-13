package com.auritolk.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * Android 14-16+ compliant Foreground Service keeping microphone capture, on-device whisper.cpp,
 * and private earpiece/earbuds TTS alive when the user minimizes AuriTolk, switches apps, or locks the screen.
 *
 * Privacy guarantee: Notification text stays strictly neutral ("AuriTolk — Active") so third-party
 * apps holding NotificationListenerService can NEVER harvest meeting topics or spoken text.
 */
class AuriTolkAudioService : Service() {

    companion object {
        const val CHANNEL_ID = "auritolk_active_audio"
        const val NOTIFICATION_ID = 4101
        const val ACTION_START = "com.auritolk.app.ACTION_START_AUDIO"
        const val ACTION_PAUSE = "com.auritolk.app.ACTION_PAUSE_AUDIO"
        const val ACTION_RESUME = "com.auritolk.app.ACTION_RESUME_AUDIO"
        const val ACTION_STOP = "com.auritolk.app.ACTION_STOP_AUDIO"

        @Volatile
        var isRunning: Boolean = false
            private set

        @Volatile
        var controlListener: ((String) -> Unit)? = null
    }

    private var wakeLock: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                isRunning = false
                releaseWakeLock()
                controlListener?.invoke("stop")
                try {
                    stopForeground(STOP_FOREGROUND_REMOVE)
                } catch (_: Throwable) {
                    // Ignore
                }
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_PAUSE -> {
                controlListener?.invoke("pause")
                updateNotification(paused = true)
                return START_STICKY
            }
            ACTION_RESUME -> {
                controlListener?.invoke("resume")
                updateNotification(paused = false)
                return START_STICKY
            }
            ACTION_START, null -> {
                ensureNeutralChannel()
                acquireWakeLock()
                val notification = buildNeutralNotification(paused = false)
                try {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        startForeground(
                            NOTIFICATION_ID,
                            notification,
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                        )
                    } else {
                        startForeground(NOTIFICATION_ID, notification)
                    }
                    isRunning = true
                } catch (_: Throwable) {
                    // Android 14+ throws SecurityException if RECORD_AUDIO is missing or FGS start is blocked
                    isRunning = false
                    releaseWakeLock()
                    stopSelf()
                    return START_NOT_STICKY
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        isRunning = false
        releaseWakeLock()
        super.onDestroy()
    }

    private fun acquireWakeLock() {
        try {
            if (wakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            val wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "AuriTolk::OfflineLiveAudio")
            wl.setReferenceCounted(false)
            // Safe 4-hour maximum bound so battery can never leak indefinitely
            wl.acquire(4L * 60L * 60L * 1000L)
            wakeLock = wl
        } catch (_: Throwable) {
            // Non-fatal on restricted OEM builds
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Throwable) {
            // Ignore
        }
        wakeLock = null
    }

    private fun updateNotification(paused: Boolean) {
        try {
            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            manager.notify(NOTIFICATION_ID, buildNeutralNotification(paused))
        } catch (_: Throwable) {
            // Ignore
        }
    }

    private fun ensureNeutralChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java) ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AuriTolk Active Audio",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Neutral lock-screen controls while 100% offline live translation runs in background."
                setShowBadge(false)
                lockscreenVisibility = Notification.VISIBILITY_PUBLIC
            }
            manager.createNotificationChannel(channel)
        }
    }

    private fun actionPendingIntent(action: String, reqCode: Int): PendingIntent {
        val intent = Intent(this, AuriTolkAudioService::class.java).apply { this.action = action }
        return PendingIntent.getService(
            this,
            reqCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun openAppPendingIntent(): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        return PendingIntent.getActivity(
            this,
            40,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun buildNeutralNotification(paused: Boolean): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        val toggleAction = if (paused) ACTION_RESUME else ACTION_PAUSE
        val toggleLabel = if (paused) "Resume" else "Pause"
        val subtitle = if (paused) {
            "100% Offline Audio Paused"
        } else {
            "100% Offline Live Translation Active (RAM Only)"
        }
        return builder
            .setContentTitle("AuriTolk — Active")
            .setContentText(subtitle)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentIntent(openAppPendingIntent())
            .setOngoing(true)
            .addAction(
                Notification.Action.Builder(null as Icon?, toggleLabel, actionPendingIntent(toggleAction, 1)).build()
            )
            .addAction(
                Notification.Action.Builder(null as Icon?, "Stop", actionPendingIntent(ACTION_STOP, 2)).build()
            )
            .build()
    }
}
