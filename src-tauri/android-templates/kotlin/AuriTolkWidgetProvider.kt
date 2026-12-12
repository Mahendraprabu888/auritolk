package com.auritolk.app

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.widget.RemoteViews

/**
 * Native 4x1 / 2x2 Android Home Screen Widget for AuriTolk.
 * Provides 1-tap deep-link launch into Live Meeting, Voice Interpreter, QR Bridge, or Latest Summary.
 */
class AuriTolkWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(
        context: Context,
        appWidgetManager: AppWidgetManager,
        appWidgetIds: IntArray
    ) {
        for (widgetId in appWidgetIds) {
            val views = RemoteViews(context.packageName, R.layout.widget_auritolk)
            views.setOnClickPendingIntent(
                R.id.btn_widget_meeting,
                buildQuickLaunchIntent(context, "meeting", 101)
            )
            views.setOnClickPendingIntent(
                R.id.btn_widget_interpreter,
                buildQuickLaunchIntent(context, "interpreter", 102)
            )
            views.setOnClickPendingIntent(
                R.id.btn_widget_bridge,
                buildQuickLaunchIntent(context, "bridge", 103)
            )
            views.setOnClickPendingIntent(
                R.id.btn_widget_latest,
                buildQuickLaunchIntent(context, "latest", 104)
            )
            appWidgetManager.updateAppWidget(widgetId, views)
        }
    }

    private fun buildQuickLaunchIntent(
        context: Context,
        quickAction: String,
        requestCode: Int
    ): PendingIntent {
        val launchIntent = context.packageManager
            .getLaunchIntentForPackage(context.packageName)
            ?.apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
                data = Uri.parse("auritolk://open?quick=$quickAction")
                putExtra("auritolk_quick_action", quickAction)
            }
            ?: Intent(Intent.ACTION_VIEW, Uri.parse("auritolk://open?quick=$quickAction"))

        return PendingIntent.getActivity(
            context,
            requestCode,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }
}
