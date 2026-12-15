package com.msgdelay.whatsapp

import android.Manifest
import android.app.DatePickerDialog
import android.app.TimePickerDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AttachFile
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Schedule
import androidx.compose.material.icons.filled.Send
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilterChipDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.msgdelay.whatsapp.accessibility.WhatsAppAccessibilityService
import com.msgdelay.whatsapp.data.AppDatabase
import com.msgdelay.whatsapp.data.DeliveryStatus
import com.msgdelay.whatsapp.data.PayloadType
import com.msgdelay.whatsapp.data.ScheduledMessageEntity
import com.msgdelay.whatsapp.scheduler.MessageAlarmScheduler
import com.msgdelay.whatsapp.scheduler.WhatsAppDispatcher
import com.msgdelay.whatsapp.util.AttachmentStorage
import com.msgdelay.whatsapp.util.NotificationHelper
import com.msgdelay.whatsapp.util.StoredAttachment
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

private val Emerald = Color(0xFF10B981)
private val Slate950 = Color(0xFF020617)
private val Slate900 = Color(0xFF0F172A)
private val Slate800 = Color(0xFF1E293B)
private val Slate400 = Color(0xFF94A3B8)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        NotificationHelper.ensureChannel(this)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    primary = Emerald,
                    background = Slate950,
                    surface = Slate900,
                    onPrimary = Slate950,
                    onBackground = Color.White,
                    onSurface = Color.White
                )
            ) {
                SchedulerAppScreen()
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SchedulerAppScreen() {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val dao = remember { AppDatabase.getInstance(context).scheduledMessageDao() }
    val allMessages by dao.observeAll().collectAsState(initial = emptyList())

    var accessibilityEnabled by remember {
        mutableStateOf(WhatsAppAccessibilityService.isServiceEnabled(context))
    }
    var exactAlarmAllowed by remember {
        mutableStateOf(MessageAlarmScheduler.canScheduleExactAlarms(context))
    }
    var notificationsGranted by remember {
        mutableStateOf(hasNotificationPermission(context))
    }

    DisposableEffect(lifecycleOwner) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_RESUME) {
                accessibilityEnabled = WhatsAppAccessibilityService.isServiceEnabled(context)
                exactAlarmAllowed = MessageAlarmScheduler.canScheduleExactAlarms(context)
                notificationsGranted = hasNotificationPermission(context)
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    val notificationLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        notificationsGranted = granted
    }

    var phoneNumber by remember { mutableStateOf("") }
    var recipientName by remember { mutableStateOf("") }
    var whatsappPackage by remember { mutableStateOf("com.whatsapp") }
    var selectedType by remember { mutableStateOf(PayloadType.TEXT) }
    var messageText by remember { mutableStateOf("") }
    var pickedAttachment by remember { mutableStateOf<StoredAttachment?>(null) }
    var scheduledAtMillis by remember {
        mutableLongStateOf(System.currentTimeMillis() + 5 * 60_000L)
    }
    var activeFilter by remember { mutableStateOf("UPCOMING") }

    val filePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            val stored = withContext(Dispatchers.IO) {
                AttachmentStorage.copyUriToInternalStorage(context, uri)
            }
            if (stored == null) {
                Toast.makeText(context, "Unable to read selected file", Toast.LENGTH_SHORT).show()
            } else {
                pickedAttachment = stored
            }
        }
    }

    val filteredMessages = remember(allMessages, activeFilter) {
        when (activeFilter) {
            "UPCOMING" -> allMessages.filter {
                it.status == DeliveryStatus.SCHEDULED.name || it.status == DeliveryStatus.SENDING.name
            }
            "SENT" -> allMessages.filter { it.status == DeliveryStatus.SENT.name }
            "FAILED" -> allMessages.filter { it.status == DeliveryStatus.FAILED.name }
            else -> allMessages
        }
    }

    Scaffold(
        containerColor = Slate950,
        topBar = {
            Surface(color = Slate900, tonalElevation = 2.dp) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Default.Schedule,
                        contentDescription = null,
                        tint = Emerald,
                        modifier = Modifier.size(26.dp)
                    )
                    Spacer(Modifier.width(10.dp))
                    Column {
                        Text(
                            "WA Scheduler",
                            style = MaterialTheme.typography.titleMedium,
                            fontWeight = FontWeight.Bold
                        )
                        Text(
                            "Standalone WhatsApp Delay App",
                            style = MaterialTheme.typography.bodySmall,
                            color = Slate400
                        )
                    }
                }
            }
        }
    ) { padding ->
        LazyColumn(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
                .padding(horizontal = 14.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp)
        ) {
            item { Spacer(Modifier.height(4.dp)) }

            // Setup & Permissions Card
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Slate900),
                    border = BorderStroke(1.dp, Slate800),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Text(
                            "Required Android Permissions",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold
                        )
                        PermissionRow(
                            label = "Accessibility Auto-Send",
                            granted = accessibilityEnabled,
                            actionLabel = "Enable"
                        ) {
                            context.startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS))
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            PermissionRow(
                                label = "Exact Alarm Timing",
                                granted = exactAlarmAllowed,
                                actionLabel = "Allow"
                            ) {
                                context.startActivity(
                                    Intent(
                                        Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                                        Uri.parse("package:${context.packageName}")
                                    )
                                )
                            }
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                            PermissionRow(
                                label = "Status Notifications",
                                granted = notificationsGranted,
                                actionLabel = "Grant"
                            ) {
                                notificationLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        }
                        Text(
                            "Note: Keep screen unlocked when an alarm fires so WhatsApp can auto-send.",
                            style = MaterialTheme.typography.labelSmall,
                            color = Slate400
                        )
                    }
                }
            }

            // Composer Card
            item {
                Card(
                    colors = CardDefaults.cardColors(containerColor = Slate900),
                    border = BorderStroke(1.dp, Slate800),
                    shape = RoundedCornerShape(16.dp)
                ) {
                    Column(
                        modifier = Modifier.padding(14.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Text(
                            "Schedule Message",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold
                        )

                        OutlinedTextField(
                            value = phoneNumber,
                            onValueChange = { phoneNumber = it },
                            label = { Text("Phone Number (e.g. +919876543210)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            colors = outlinedColors()
                        )

                        OutlinedTextField(
                            value = recipientName,
                            onValueChange = { recipientName = it },
                            label = { Text("Label / Contact Name (Optional)") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                            colors = outlinedColors()
                        )

                        // Target WhatsApp App
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            listOf(
                                "com.whatsapp" to "WhatsApp",
                                "com.whatsapp.w4b" to "WA Business"
                            ).forEach { (pkg, title) ->
                                FilterChip(
                                    selected = whatsappPackage == pkg,
                                    onClick = { whatsappPackage = pkg },
                                    label = { Text(title) },
                                    colors = chipColors()
                                )
                            }
                        }

                        // Payload Type
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            PayloadType.entries.forEach { type ->
                                FilterChip(
                                    selected = selectedType == type,
                                    onClick = {
                                        selectedType = type
                                        if (type == PayloadType.TEXT) {
                                            AttachmentStorage.deleteFileIfExists(pickedAttachment?.absolutePath)
                                            pickedAttachment = null
                                        }
                                    },
                                    label = { Text(type.name) },
                                    colors = chipColors()
                                )
                            }
                        }

                        if (selectedType != PayloadType.TEXT) {
                            OutlinedButton(
                                onClick = {
                                    val mime = when (selectedType) {
                                        PayloadType.IMAGE -> arrayOf("image/*")
                                        PayloadType.VIDEO -> arrayOf("video/*")
                                        PayloadType.AUDIO -> arrayOf("audio/*")
                                        PayloadType.DOCUMENT -> arrayOf("*/*")
                                        PayloadType.TEXT -> arrayOf("*/*")
                                    }
                                    filePicker.launch(mime)
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(Icons.Default.AttachFile, contentDescription = null)
                                Spacer(Modifier.width(8.dp))
                                Text(
                                    text = pickedAttachment?.displayName
                                        ?: "Pick ${selectedType.name.lowercase()} file",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis
                                )
                            }
                        }

                        OutlinedTextField(
                            value = messageText,
                            onValueChange = { messageText = it },
                            label = {
                                Text(if (selectedType == PayloadType.TEXT) "Message Text" else "Caption (Optional)")
                            },
                            minLines = 3,
                            modifier = Modifier.fillMaxWidth(),
                            colors = outlinedColors()
                        )

                        // Date & Time Picker + Presets
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            Text(
                                "Send at: ${formatMillis(scheduledAtMillis)}",
                                style = MaterialTheme.typography.bodySmall,
                                color = Emerald,
                                fontWeight = FontWeight.Medium
                            )
                            OutlinedButton(onClick = {
                                openDateTimePicker(context, scheduledAtMillis) { picked ->
                                    scheduledAtMillis = picked
                                }
                            }) {
                                Text("Change Time")
                            }
                        }

                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            listOf(1, 5, 15, 60).forEach { mins ->
                                FilterChip(
                                    selected = false,
                                    onClick = {
                                        scheduledAtMillis = System.currentTimeMillis() + mins * 60_000L
                                    },
                                    label = { Text("+${mins}m") },
                                    colors = chipColors()
                                )
                            }
                        }

                        Button(
                            onClick = {
                                val digits = WhatsAppDispatcher.normalizeDigits(phoneNumber)
                                if (digits.length < 7 || digits.length > 15) {
                                    Toast.makeText(
                                        context,
                                        "Enter valid phone with country code",
                                        Toast.LENGTH_SHORT
                                    ).show()
                                    return@Button
                                }
                                if (selectedType == PayloadType.TEXT && messageText.isBlank()) {
                                    Toast.makeText(context, "Message text required", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }
                                if (selectedType != PayloadType.TEXT && pickedAttachment == null) {
                                    Toast.makeText(context, "Pick a file to send", Toast.LENGTH_SHORT).show()
                                    return@Button
                                }

                                val entity = ScheduledMessageEntity(
                                    phoneNumber = "+$digits",
                                    recipientName = recipientName.ifBlank { "+$digits" },
                                    messageType = selectedType.name,
                                    messageText = messageText.trim(),
                                    attachmentPath = pickedAttachment?.absolutePath,
                                    attachmentMimeType = pickedAttachment?.mimeType,
                                    attachmentName = pickedAttachment?.displayName,
                                    whatsappPackage = whatsappPackage,
                                    scheduledAtMillis = scheduledAtMillis
                                )

                                scope.launch {
                                    withContext(Dispatchers.IO) {
                                        dao.insert(entity)
                                        MessageAlarmScheduler.schedule(
                                            context,
                                            entity.id,
                                            entity.scheduledAtMillis
                                        )
                                    }
                                    messageText = ""
                                    pickedAttachment = null
                                    Toast.makeText(context, "Message scheduled!", Toast.LENGTH_SHORT).show()
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                            colors = ButtonDefaults.buttonColors(
                                containerColor = Emerald,
                                contentColor = Slate950
                            ),
                            shape = RoundedCornerShape(12.dp)
                        ) {
                            Icon(Icons.Default.Send, contentDescription = null, modifier = Modifier.size(18.dp))
                            Spacer(Modifier.width(8.dp))
                            Text("Schedule Message", fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }

            // Queue Header & Filter
            item {
                FlowRow(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    listOf("UPCOMING", "SENT", "FAILED", "ALL").forEach { tab ->
                        FilterChip(
                            selected = activeFilter == tab,
                            onClick = { activeFilter = tab },
                            label = { Text(tab) },
                            colors = chipColors()
                        )
                    }
                }
            }

            if (filteredMessages.isEmpty()) {
                item {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(vertical = 24.dp),
                        contentAlignment = Alignment.Center
                    ) {
                        Text("No messages in $activeFilter", color = Slate400)
                    }
                }
            } else {
                items(filteredMessages, key = { it.id }) { msg ->
                    QueueMessageCard(
                        msg = msg,
                        onSendNow = {
                            scope.launch {
                                withContext(Dispatchers.IO) {
                                    MessageAlarmScheduler.cancel(context, msg.id)
                                    WhatsAppDispatcher.dispatch(context, msg)
                                }
                            }
                        },
                        onCancel = {
                            scope.launch {
                                withContext(Dispatchers.IO) {
                                    MessageAlarmScheduler.cancel(context, msg.id)
                                    dao.updateStatus(msg.id, DeliveryStatus.CANCELLED.name, null, null)
                                }
                            }
                        },
                        onDelete = {
                            scope.launch {
                                withContext(Dispatchers.IO) {
                                    MessageAlarmScheduler.cancel(context, msg.id)
                                    AttachmentStorage.deleteFileIfExists(msg.attachmentPath)
                                    dao.deleteById(msg.id)
                                }
                            }
                        }
                    )
                }
            }

            item { Spacer(Modifier.height(24.dp)) }
        }
    }
}

@Composable
private fun PermissionRow(
    label: String,
    granted: Boolean,
    actionLabel: String,
    onAction: () -> Unit
) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = if (granted) Icons.Default.CheckCircle else Icons.Default.Warning,
                contentDescription = null,
                tint = if (granted) Emerald else Color(0xFFF59E0B),
                modifier = Modifier.size(18.dp)
            )
            Spacer(Modifier.width(8.dp))
            Text(label, style = MaterialTheme.typography.bodySmall)
        }
        if (!granted) {
            OutlinedButton(onClick = onAction) {
                Text(actionLabel, style = MaterialTheme.typography.labelSmall)
            }
        } else {
            Text("Ready", style = MaterialTheme.typography.labelSmall, color = Emerald)
        }
    }
}

@Composable
private fun QueueMessageCard(
    msg: ScheduledMessageEntity,
    onSendNow: () -> Unit,
    onCancel: () -> Unit,
    onDelete: () -> Unit
) {
    val statusColor = when (msg.status) {
        DeliveryStatus.SENT.name -> Emerald
        DeliveryStatus.FAILED.name -> Color(0xFFF43F5E)
        DeliveryStatus.SENDING.name -> Color(0xFFF59E0B)
        DeliveryStatus.SCHEDULED.name -> Color(0xFF38BDF8)
        else -> Slate400
    }

    Card(
        colors = CardDefaults.cardColors(containerColor = Slate900),
        border = BorderStroke(1.dp, Slate800),
        shape = RoundedCornerShape(14.dp)
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    msg.recipientName,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold
                )
                Text(
                    "${msg.status} • ${msg.messageType}",
                    style = MaterialTheme.typography.labelSmall,
                    color = statusColor,
                    fontWeight = FontWeight.Bold
                )
            }

            if (!msg.attachmentName.isNullOrBlank()) {
                Text(
                    "Attachment: ${msg.attachmentName}",
                    style = MaterialTheme.typography.labelSmall,
                    color = Color(0xFF93C5FD)
                )
            }

            if (msg.messageText.isNotBlank()) {
                Text(
                    msg.messageText,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Text(
                "Target: ${formatMillis(msg.scheduledAtMillis)}",
                style = MaterialTheme.typography.labelSmall,
                color = Slate400
            )

            if (!msg.lastError.isNullOrBlank()) {
                Text(
                    msg.lastError,
                    style = MaterialTheme.typography.labelSmall,
                    color = Color(0xFFF43F5E)
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End
            ) {
                if (msg.status == DeliveryStatus.SCHEDULED.name || msg.status == DeliveryStatus.FAILED.name) {
                    IconButton(onClick = onSendNow) {
                        Icon(Icons.Default.PlayArrow, contentDescription = "Send Now", tint = Emerald)
                    }
                }
                if (msg.status == DeliveryStatus.SCHEDULED.name) {
                    IconButton(onClick = onCancel) {
                        Icon(Icons.Default.Cancel, contentDescription = "Cancel", tint = Slate400)
                    }
                }
                IconButton(onClick = onDelete) {
                    Icon(Icons.Default.Delete, contentDescription = "Delete", tint = Color(0xFFF43F5E))
                }
            }
        }
    }
}

@Composable
private fun outlinedColors() = OutlinedTextFieldDefaults.colors(
    focusedBorderColor = Emerald,
    unfocusedBorderColor = Slate800,
    focusedTextColor = Color.White,
    unfocusedTextColor = Color.White
)

@Composable
private fun chipColors() = FilterChipDefaults.filterChipColors(
    selectedContainerColor = Emerald.copy(alpha = 0.2f),
    selectedLabelColor = Emerald,
    containerColor = Slate950,
    labelColor = Slate400
)

private fun hasNotificationPermission(context: android.content.Context): Boolean {
    return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.POST_NOTIFICATIONS
        ) == PackageManager.PERMISSION_GRANTED
    } else {
        true
    }
}

private fun formatMillis(millis: Long): String {
    return SimpleDateFormat("dd MMM yyyy, hh:mm a", Locale.getDefault()).format(Date(millis))
}

private fun openDateTimePicker(
    context: android.content.Context,
    initialMillis: Long,
    onPicked: (Long) -> Unit
) {
    val cal = Calendar.getInstance().apply { timeInMillis = initialMillis }
    DatePickerDialog(
        context,
        { _, year, month, day ->
            TimePickerDialog(
                context,
                { _, hour, minute ->
                    val picked = Calendar.getInstance().apply {
                        set(year, month, day, hour, minute, 0)
                        set(Calendar.MILLISECOND, 0)
                    }
                    onPicked(picked.timeInMillis)
                },
                cal.get(Calendar.HOUR_OF_DAY),
                cal.get(Calendar.MINUTE),
                false
            ).show()
        },
        cal.get(Calendar.YEAR),
        cal.get(Calendar.MONTH),
        cal.get(Calendar.DAY_OF_MONTH)
    ).show()
}
