package com.msgdelay.whatsapp.data

import androidx.room.Entity
import androidx.room.PrimaryKey
import java.util.UUID

enum class PayloadType {
    TEXT,
    IMAGE,
    VIDEO,
    DOCUMENT,
    AUDIO
}

enum class DeliveryStatus {
    SCHEDULED,
    SENDING,
    SENT,
    FAILED,
    CANCELLED
}

@Entity(tableName = "scheduled_messages")
data class ScheduledMessageEntity(
    @PrimaryKey val id: String = UUID.randomUUID().toString(),
    val phoneNumber: String,
    val recipientName: String,
    val messageType: String,
    val messageText: String,
    val attachmentPath: String? = null,
    val attachmentMimeType: String? = null,
    val attachmentName: String? = null,
    val whatsappPackage: String = "com.whatsapp",
    val scheduledAtMillis: Long,
    val status: String = DeliveryStatus.SCHEDULED.name,
    val lastError: String? = null,
    val sentAtMillis: Long? = null,
    val createdAtMillis: Long = System.currentTimeMillis()
)
