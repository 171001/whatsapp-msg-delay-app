package com.msgdelay.whatsapp.data

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ScheduledMessageDao {
    @Query("SELECT * FROM scheduled_messages ORDER BY scheduledAtMillis DESC")
    fun observeAll(): Flow<List<ScheduledMessageEntity>>

    @Query("SELECT * FROM scheduled_messages WHERE id = :id LIMIT 1")
    suspend fun getById(id: String): ScheduledMessageEntity?

    @Query("SELECT * FROM scheduled_messages WHERE status = 'SCHEDULED'")
    suspend fun getAllScheduled(): List<ScheduledMessageEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(entity: ScheduledMessageEntity)

    @Query(
        "UPDATE scheduled_messages SET status = :status, lastError = :lastError, sentAtMillis = :sentAtMillis WHERE id = :id"
    )
    suspend fun updateStatus(id: String, status: String, lastError: String?, sentAtMillis: Long?)

    @Query("DELETE FROM scheduled_messages WHERE id = :id")
    suspend fun deleteById(id: String)
}
