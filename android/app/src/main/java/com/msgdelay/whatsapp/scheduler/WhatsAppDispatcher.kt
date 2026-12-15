package com.msgdelay.whatsapp.scheduler

import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.FileProvider
import com.msgdelay.whatsapp.accessibility.PendingDispatchState
import com.msgdelay.whatsapp.accessibility.WhatsAppAccessibilityService
import com.msgdelay.whatsapp.data.AppDatabase
import com.msgdelay.whatsapp.data.DeliveryStatus
import com.msgdelay.whatsapp.data.PayloadType
import com.msgdelay.whatsapp.data.ScheduledMessageEntity
import com.msgdelay.whatsapp.util.NotificationHelper
import java.io.File

object WhatsAppDispatcher {

    fun normalizeDigits(raw: String): String {
        return raw.replace(Regex("[^0-9]"), "")
    }

    fun isPackageInstalled(context: Context, packageName: String): Boolean {
        return runCatching {
            context.packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            true
        }.recoverCatching {
            @Suppress("DEPRECATION")
            context.packageManager.getPackageInfo(packageName, 0)
            true
        }.getOrDefault(false)
    }

    suspend fun dispatch(context: Context, msg: ScheduledMessageEntity) {
        val dao = AppDatabase.getInstance(context).scheduledMessageDao()

        if (!isPackageInstalled(context, msg.whatsappPackage)) {
            failMessage(
                context,
                msg,
                "Target app (${msg.whatsappPackage}) is not installed on this device."
            )
            return
        }

        val km = context.getSystemService(Context.KEYGUARD_SERVICE) as KeyguardManager
        if (km.isKeyguardLocked) {
            failMessage(
                context,
                msg,
                "Device screen was locked at send time. Unlock your phone and tap Send Now."
            )
            return
        }

        if (!WhatsAppAccessibilityService.isServiceEnabled(context)) {
            failMessage(
                context,
                msg,
                "Accessibility Auto-Send service is disabled. Enable it in Settings."
            )
            return
        }

        val digits = normalizeDigits(msg.phoneNumber)
        if (digits.length < 7 || digits.length > 15) {
            failMessage(context, msg, "Invalid phone number: ${msg.phoneNumber}")
            return
        }

        val payloadType = runCatching { PayloadType.valueOf(msg.messageType) }
            .getOrDefault(PayloadType.TEXT)

        val intent = if (payloadType == PayloadType.TEXT) {
            val encodedText = Uri.encode(msg.messageText)
            Intent(
                Intent.ACTION_VIEW,
                Uri.parse("https://api.whatsapp.com/send?phone=$digits&text=$encodedText")
            ).apply {
                setPackage(msg.whatsappPackage)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        } else {
            val path = msg.attachmentPath
            val file = if (path != null) File(path) else null
            if (file == null || !file.exists()) {
                failMessage(context, msg, "Attachment file is missing on device.")
                return
            }
            val uri = FileProvider.getUriForFile(
                context,
                "${context.packageName}.fileprovider",
                file
            )
            Intent(Intent.ACTION_SEND).apply {
                type = msg.attachmentMimeType ?: "*/*"
                putExtra(Intent.EXTRA_STREAM, uri)
                if (msg.messageText.isNotBlank()) {
                    putExtra(Intent.EXTRA_TEXT, msg.messageText)
                }
                putExtra("jid", "$digits@s.whatsapp.net")
                setPackage(msg.whatsappPackage)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            }
        }

        dao.updateStatus(msg.id, DeliveryStatus.SENDING.name, null, null)
        PendingDispatchState.arm(msg.id, msg.whatsappPackage)

        runCatching {
            context.startActivity(intent)
        }.onFailure { err ->
            PendingDispatchState.clear(msg.id)
            failMessage(context, msg, err.message ?: "Unable to launch WhatsApp")
        }
    }

    private suspend fun failMessage(
        context: Context,
        msg: ScheduledMessageEntity,
        reason: String
    ) {
        AppDatabase.getInstance(context).scheduledMessageDao().updateStatus(
            id = msg.id,
            status = DeliveryStatus.FAILED.name,
            lastError = reason,
            sentAtMillis = null
        )
        NotificationHelper.postStatusNotification(
            context,
            msg.id.hashCode(),
            "WhatsApp Send Failed (${msg.recipientName})",
            reason
        )
    }
}
