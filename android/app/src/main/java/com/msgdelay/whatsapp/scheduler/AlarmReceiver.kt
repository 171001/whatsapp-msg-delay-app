package com.msgdelay.whatsapp.scheduler

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import com.msgdelay.whatsapp.data.AppDatabase
import com.msgdelay.whatsapp.data.DeliveryStatus
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class AlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        val messageId = MessageAlarmScheduler.extractMessageId(intent) ?: return
        val pendingResult = goAsync()
        val appContext = context.applicationContext

        CoroutineScope(Dispatchers.IO).launch {
            try {
                val msg = AppDatabase.getInstance(appContext).scheduledMessageDao().getById(messageId)
                if (msg != null && msg.status == DeliveryStatus.SCHEDULED.name) {
                    WhatsAppDispatcher.dispatch(appContext, msg)
                }
            } finally {
                pendingResult.finish()
            }
        }
    }
}
