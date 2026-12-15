package com.msgdelay.whatsapp.accessibility

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.AccessibilityServiceInfo
import android.content.Context
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityManager
import android.view.accessibility.AccessibilityNodeInfo
import com.msgdelay.whatsapp.data.AppDatabase
import com.msgdelay.whatsapp.data.DeliveryStatus
import com.msgdelay.whatsapp.util.NotificationHelper
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch

class WhatsAppAccessibilityService : AccessibilityService() {

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        val pkg = event?.packageName?.toString()
        val active = PendingDispatchState.peekActive(pkg) ?: return
        val root = rootInActiveWindow ?: return

        val sendButton = findSendButton(root, active.whatsappPackage) ?: return

        if (sendButton.isEnabled && sendButton.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
            PendingDispatchState.clear(active.messageId)
            val now = System.currentTimeMillis()
            val ctx = applicationContext
            scope.launch {
                val dao = AppDatabase.getInstance(ctx).scheduledMessageDao()
                dao.updateStatus(
                    id = active.messageId,
                    status = DeliveryStatus.SENT.name,
                    lastError = null,
                    sentAtMillis = now
                )
                NotificationHelper.postStatusNotification(
                    ctx,
                    active.messageId.hashCode(),
                    "WhatsApp Message Sent",
                    "Scheduled message was dispatched automatically."
                )
            }
        }
    }

    override fun onInterrupt() {
        // No-op
    }

    private fun findSendButton(root: AccessibilityNodeInfo, pkg: String): AccessibilityNodeInfo? {
        val candidateIds = listOf(
            "$pkg:id/send",
            "$pkg:id/send_btn",
            "com.whatsapp:id/send",
            "com.whatsapp.w4b:id/send"
        )
        for (viewId in candidateIds) {
            val matches = root.findAccessibilityNodeInfosByViewId(viewId)
            val clickable = matches?.firstOrNull { it.isClickable && it.isVisibleToUser }
            if (clickable != null) return clickable
        }

        // Fallback: look for AccessibilityNodeInfo with contentDescription "Send"
        val byDesc = root.findAccessibilityNodeInfosByText("Send")
        return byDesc?.firstOrNull { node ->
            node.isClickable &&
                node.isVisibleToUser &&
                node.contentDescription?.toString()?.equals("Send", ignoreCase = true) == true
        }
    }

    companion object {
        fun isServiceEnabled(context: Context): Boolean {
            val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as AccessibilityManager
            val enabled = am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_GENERIC)
            val targetPackage = context.packageName
            return enabled.any {
                it.resolveInfo?.serviceInfo?.packageName == targetPackage &&
                    it.resolveInfo?.serviceInfo?.name == WhatsAppAccessibilityService::class.java.name
            }
        }
    }
}
