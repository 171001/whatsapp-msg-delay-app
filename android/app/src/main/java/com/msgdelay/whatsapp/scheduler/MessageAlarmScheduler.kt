package com.msgdelay.whatsapp.scheduler

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build
import com.msgdelay.whatsapp.data.AppDatabase

object MessageAlarmScheduler {
    private const val EXTRA_MESSAGE_ID = "extra_message_id"

    fun canScheduleExactAlarms(context: Context): Boolean {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            am.canScheduleExactAlarms()
        } else {
            true
        }
    }

    fun schedule(context: Context, messageId: String, triggerAtMillis: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val pending = createPendingIntent(context, messageId)
        val trigger = maxOf(triggerAtMillis, System.currentTimeMillis() + 1000L)

        if (canScheduleExactAlarms(context)) {
            am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending)
        } else {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, trigger, pending)
        }
    }

    fun cancel(context: Context, messageId: String) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(createPendingIntent(context, messageId))
    }

    suspend fun rescheduleAllPending(context: Context) {
        val scheduled = AppDatabase.getInstance(context).scheduledMessageDao().getAllScheduled()
        for (msg in scheduled) {
            schedule(context, msg.id, msg.scheduledAtMillis)
        }
    }

    private fun createPendingIntent(context: Context, messageId: String): PendingIntent {
        val intent = Intent(context, AlarmReceiver::class.java).apply {
            action = "com.msgdelay.whatsapp.ACTION_DISPATCH_$messageId"
            putExtra(EXTRA_MESSAGE_ID, messageId)
        }
        return PendingIntent.getBroadcast(
            context,
            messageId.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    fun extractMessageId(intent: Intent?): String? {
        return intent?.getStringExtra(EXTRA_MESSAGE_ID)
    }
}
