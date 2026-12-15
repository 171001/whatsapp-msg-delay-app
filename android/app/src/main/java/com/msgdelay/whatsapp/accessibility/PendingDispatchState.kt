package com.msgdelay.whatsapp.accessibility

data class ArmedDispatch(
    val messageId: String,
    val whatsappPackage: String,
    val expiresAtMillis: Long
)

object PendingDispatchState {
    @Volatile
    private var armed: ArmedDispatch? = null

    fun arm(messageId: String, whatsappPackage: String, ttlMillis: Long = 35_000L) {
        armed = ArmedDispatch(
            messageId = messageId,
            whatsappPackage = whatsappPackage,
            expiresAtMillis = System.currentTimeMillis() + ttlMillis
        )
    }

    fun peekActive(packageName: String?): ArmedDispatch? {
        val current = armed ?: return null
        if (System.currentTimeMillis() > current.expiresAtMillis) {
            armed = null
            return null
        }
        if (packageName != null && packageName != current.whatsappPackage) {
            return null
        }
        return current
    }

    fun clear(messageId: String? = null) {
        if (messageId == null || armed?.messageId == messageId) {
            armed = null
        }
    }
}
