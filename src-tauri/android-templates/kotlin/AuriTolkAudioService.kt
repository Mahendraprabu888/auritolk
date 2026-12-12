package com.auritolk.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.os.Build
import android.os.IBinder

/**
 * Foreground Service keeping microphone & optional AudioPlaybackCapture active when the screen locks.
 * Privacy guarantee: Notification text stays strictly neutral ("AuriTolk — Active") so third-party
 * apps holding NotificationListenerService can NEVER harvest meeting titles or speech snippets.
 */
class AuriTolkAudioService : Service() {

    companion object {
        const val CHANNEL_ID = "auritolk_active_audio"
        const val NOTIFICATION_ID = 4101
        const val ACTION_START = "com.auritolk.app.ACTION_START_AUDIO"
        const val ACTION_PAUSE = "com.auritolk.app.ACTION_PAUSE_AUDIO"
        const val ACTION_PIN = "com.auritolk.app.ACTION_PIN_HIGHLIGHT"
        const val ACTION_STOP = "com.auritolk.app.ACTION_STOP_AUDIO"
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return START_NOT_STICKY
            }
            ACTION_START, ACTION_PAUSE, ACTION_PIN, null -> {
                ensureNeutralChannel()
                val notification = buildNeutralNotification()
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(
                        NOTIFICATION_ID,
                        notification,
                        ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                    )
                } else {
                    startForeground(NOTIFICATION_ID, notification)
                }
            }
        }
        return START_STICKY
    }

    private fun ensureNeutralChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val manager = getSystemService(NotificationManager::class.java)
            val channel = NotificationChannel(
                CHANNEL_ID,
                "AuriTolk Active Audio",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Neutral lock-screen controls while offline audio processing is active."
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

    private fun buildNeutralNotification(): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("AuriTolk — Active")
            .setContentText("100% Offline RAM Audio Processing")
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setOngoing(true)
            .addAction(
                Notification.Action.Builder(null as Icon?, "Pause", actionPendingIntent(ACTION_PAUSE, 1)).build()
            )
            .addAction(
                Notification.Action.Builder(null as Icon?, "Pin", actionPendingIntent(ACTION_PIN, 2)).build()
            )
            .addAction(
                Notification.Action.Builder(null as Icon?, "Stop", actionPendingIntent(ACTION_STOP, 3)).build()
            )
            .build()
    }
}
