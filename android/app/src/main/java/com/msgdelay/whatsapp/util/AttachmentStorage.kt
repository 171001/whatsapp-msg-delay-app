package com.msgdelay.whatsapp.util

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import java.io.File
import java.util.UUID

data class StoredAttachment(
    val absolutePath: String,
    val displayName: String,
    val mimeType: String
)

object AttachmentStorage {
    fun copyUriToInternalStorage(context: Context, uri: Uri): StoredAttachment? {
        val resolver = context.contentResolver
        val mimeType = resolver.getType(uri) ?: "application/octet-stream"
        val displayName = resolveDisplayName(context, uri) ?: "attachment_${System.currentTimeMillis()}"
        val safeName = displayName.replace(Regex("[^a-zA-Z0-9._-]"), "_")

        val dir = File(context.filesDir, "attachments")
        if (!dir.exists()) dir.mkdirs()

        val destFile = File(dir, "${UUID.randomUUID()}_$safeName")
        resolver.openInputStream(uri)?.use { input ->
            destFile.outputStream().use { output ->
                input.copyTo(output)
            }
        } ?: return null

        return StoredAttachment(
            absolutePath = destFile.absolutePath,
            displayName = displayName,
            mimeType = mimeType
        )
    }

    fun deleteFileIfExists(path: String?) {
        if (path.isNullOrBlank()) return
        runCatching { File(path).delete() }
    }

    private fun resolveDisplayName(context: Context, uri: Uri): String? {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (idx >= 0) return cursor.getString(idx)
                }
            }
        return uri.lastPathSegment
    }
}
