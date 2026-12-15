import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { DateTime } from 'luxon';
import type {
  AppSettings,
  AttachmentRecord,
  ContactRecord,
  DeliveryLogRecord,
  MessageStatus,
  MessageType,
  MissedPolicy,
  ScheduledMessageRecord,
} from '../../shared/types.js';
import { nowUtcIso } from '../utils/time.js';

interface RawMessageRow {
  id: string;
  recipient_jid: string;
  recipient_label: string;
  message_type: MessageType;
  body_text: string | null;
  status: MessageStatus;
  scheduled_at_utc: string;
  timezone: string;
  missed_policy: MissedPolicy;
  attempt_count: number;
  max_attempts: number;
  next_retry_at_utc: string | null;
  provider_message_id: string | null;
  last_error: string | null;
  sent_at_utc: string | null;
  created_at_utc: string;
  updated_at_utc: string;
}

interface RawAttachmentRow {
  id: string;
  message_id: string | null;
  media_kind: 'image' | 'video' | 'document' | 'audio';
  original_filename: string;
  stored_path: string;
  mime_type: string;
  size_bytes: number;
  sha256: string;
  is_voice_note: number;
  deleted_at_utc: string | null;
  created_at_utc: string;
}

export class Repository {
  constructor(private readonly db: DatabaseSync) {
    this.ensureDefaultSettings();
  }

  private ensureDefaultSettings(): void {
    const existing = this.db.prepare("SELECT id FROM app_settings WHERE id = 'default'").get();
    if (!existing) {
      this.db
        .prepare(
          `INSERT INTO app_settings (
            id, grace_window_minutes, min_jitter_ms, max_jitter_ms,
            hourly_send_cap, daily_send_cap, attachment_retention_days, updated_at_utc
          ) VALUES ('default', 15, 2000, 5000, 30, 150, 7, ?)`
        )
        .run(nowUtcIso());
    }
  }

  getSettings(): AppSettings {
    const row = this.db
      .prepare("SELECT * FROM app_settings WHERE id = 'default'")
      .get() as Record<string, number | string>;
    return {
      graceWindowMinutes: Number(row.grace_window_minutes),
      minJitterMs: Number(row.min_jitter_ms),
      maxJitterMs: Number(row.max_jitter_ms),
      hourlySendCap: Number(row.hourly_send_cap),
      dailySendCap: Number(row.daily_send_cap),
      attachmentRetentionDays: Number(row.attachment_retention_days),
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    const merged: AppSettings = { ...current, ...patch };
    if (merged.minJitterMs > merged.maxJitterMs) {
      throw new Error('minJitterMs must be <= maxJitterMs');
    }

    this.db
      .prepare(
        `UPDATE app_settings
         SET grace_window_minutes = ?,
             min_jitter_ms = ?,
             max_jitter_ms = ?,
             hourly_send_cap = ?,
             daily_send_cap = ?,
             attachment_retention_days = ?,
             updated_at_utc = ?
         WHERE id = 'default'`
      )
      .run(
        merged.graceWindowMinutes,
        merged.minJitterMs,
        merged.maxJitterMs,
        merged.hourlySendCap,
        merged.dailySendCap,
        merged.attachmentRetentionDays,
        nowUtcIso()
      );
    return merged;
  }

  upsertContacts(contacts: Array<Omit<ContactRecord, 'syncedAtUtc'>>): void {
    const now = nowUtcIso();
    const stmt = this.db.prepare(
      `INSERT INTO contacts_cache (jid, kind, name, phone_e164, synced_at_utc)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET
         kind = excluded.kind,
         name = excluded.name,
         phone_e164 = excluded.phone_e164,
         synced_at_utc = excluded.synced_at_utc`
    );

    this.db.exec('BEGIN');
    try {
      for (const c of contacts) {
        stmt.run(c.jid, c.kind, c.name, c.phoneE164, now);
      }
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  searchContacts(query: string, limit = 50): ContactRecord[] {
    const q = query.trim();
    const rows = q
      ? (this.db
          .prepare(
            `SELECT jid, kind, name, phone_e164, synced_at_utc
             FROM contacts_cache
             WHERE name LIKE ? OR phone_e164 LIKE ? OR jid LIKE ?
             ORDER BY kind ASC, name ASC
             LIMIT ?`
          )
          .all(`%${q}%`, `%${q}%`, `%${q}%`, limit) as Array<Record<string, string | null>>)
      : (this.db
          .prepare(
            `SELECT jid, kind, name, phone_e164, synced_at_utc
             FROM contacts_cache
             ORDER BY kind ASC, name ASC
             LIMIT ?`
          )
          .all(limit) as Array<Record<string, string | null>>);

    return rows.map((r) => ({
      jid: String(r.jid),
      kind: r.kind as 'contact' | 'group',
      name: String(r.name),
      phoneE164: r.phone_e164 ?? null,
      syncedAtUtc: String(r.synced_at_utc),
    }));
  }

  createAttachment(input: {
    id: string;
    mediaKind: 'image' | 'video' | 'document' | 'audio';
    originalFilename: string;
    storedPath: string;
    mimeType: string;
    sizeBytes: number;
    sha256: string;
    isVoiceNote: boolean;
  }): AttachmentRecord {
    const createdAt = nowUtcIso();
    this.db
      .prepare(
        `INSERT INTO attachments (
          id, message_id, media_kind, original_filename, stored_path,
          mime_type, size_bytes, sha256, is_voice_note, deleted_at_utc, created_at_utc
        ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(
        input.id,
        input.mediaKind,
        input.originalFilename,
        input.storedPath,
        input.mimeType,
        input.sizeBytes,
        input.sha256,
        input.isVoiceNote ? 1 : 0,
        createdAt
      );

    return this.getAttachment(input.id)!;
  }

  getAttachment(id: string): AttachmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM attachments WHERE id = ?')
      .get(id) as RawAttachmentRow | undefined;
    return row ? this.mapAttachment(row) : null;
  }

  getAttachmentByMessageId(messageId: string): AttachmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM attachments WHERE message_id = ? LIMIT 1')
      .get(messageId) as RawAttachmentRow | undefined;
    return row ? this.mapAttachment(row) : null;
  }

  linkAttachmentToMessage(attachmentId: string, messageId: string): void {
    const res = this.db
      .prepare('UPDATE attachments SET message_id = ? WHERE id = ? AND (message_id IS NULL OR message_id = ?)')
      .run(messageId, attachmentId, messageId);
    if (res.changes === 0) {
      throw new Error('Attachment not found or already linked to another message.');
    }
  }

  markAttachmentDeleted(id: string): void {
    this.db
      .prepare('UPDATE attachments SET deleted_at_utc = ? WHERE id = ?')
      .run(nowUtcIso(), id);
  }

  listExpiredAttachments(retentionDays: number): AttachmentRecord[] {
    if (retentionDays <= 0) return [];
    const cutoff = DateTime.utc().minus({ days: retentionDays }).toISO()!;
    const rows = this.db
      .prepare(
        `SELECT a.*
         FROM attachments a
         JOIN scheduled_messages m ON m.id = a.message_id
         WHERE a.deleted_at_utc IS NULL
           AND m.status IN ('SENT', 'CANCELLED')
           AND m.updated_at_utc <= ?`
      )
      .all(cutoff) as unknown as RawAttachmentRow[];
    return rows.map((r) => this.mapAttachment(r));
  }

  createMessage(input: {
    recipientJid: string;
    recipientLabel: string;
    messageType: MessageType;
    bodyText: string | null;
    status: MessageStatus;
    scheduledAtUtc: string;
    timezone: string;
    missedPolicy: MissedPolicy;
    attachmentId?: string | null;
  }): ScheduledMessageRecord {
    const id = crypto.randomUUID();
    const now = nowUtcIso();

    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `INSERT INTO scheduled_messages (
            id, recipient_jid, recipient_label, message_type, body_text, status,
            scheduled_at_utc, timezone, missed_policy, attempt_count, max_attempts,
            next_retry_at_utc, provider_message_id, last_error, sent_at_utc,
            created_at_utc, updated_at_utc
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 3, NULL, NULL, NULL, NULL, ?, ?)`
        )
        .run(
          id,
          input.recipientJid,
          input.recipientLabel,
          input.messageType,
          input.bodyText,
          input.status,
          input.scheduledAtUtc,
          input.timezone,
          input.missedPolicy,
          now,
          now
        );

      if (input.attachmentId) {
        this.linkAttachmentToMessage(input.attachmentId, id);
      }

      this.addDeliveryLog(id, 'CREATED', `Status: ${input.status}, target: ${input.scheduledAtUtc}`);
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getMessageById(id)!;
  }

  getMessageById(id: string): ScheduledMessageRecord | null {
    const row = this.db
      .prepare('SELECT * FROM scheduled_messages WHERE id = ?')
      .get(id) as RawMessageRow | undefined;
    if (!row) return null;
    const attachment = this.getAttachmentByMessageId(row.id);
    return this.mapMessage(row, attachment);
  }

  listMessages(statusFilter?: MessageStatus | 'ALL' | 'UPCOMING'): ScheduledMessageRecord[] {
    let rows: RawMessageRow[];
    if (!statusFilter || statusFilter === 'ALL') {
      rows = this.db
        .prepare('SELECT * FROM scheduled_messages ORDER BY scheduled_at_utc DESC')
        .all() as unknown as RawMessageRow[];
    } else if (statusFilter === 'UPCOMING') {
      rows = this.db
        .prepare(
          `SELECT * FROM scheduled_messages
           WHERE status IN ('SCHEDULED', 'QUEUED', 'SENDING')
           ORDER BY scheduled_at_utc ASC`
        )
        .all() as unknown as RawMessageRow[];
    } else {
      rows = this.db
        .prepare(
          'SELECT * FROM scheduled_messages WHERE status = ? ORDER BY scheduled_at_utc DESC'
        )
        .all(statusFilter) as unknown as RawMessageRow[];
    }

    return rows.map((row) => this.mapMessage(row, this.getAttachmentByMessageId(row.id)));
  }

  updateMessage(
    id: string,
    patch: Partial<{
      recipientJid: string;
      recipientLabel: string;
      messageType: MessageType;
      bodyText: string | null;
      status: MessageStatus;
      scheduledAtUtc: string;
      timezone: string;
      missedPolicy: MissedPolicy;
      attachmentId: string | null;
    }>
  ): ScheduledMessageRecord {
    const existing = this.getMessageById(id);
    if (!existing) {
      throw new Error('Message not found');
    }
    if (existing.status !== 'DRAFT' && existing.status !== 'SCHEDULED') {
      throw new Error(`Cannot edit message in ${existing.status} state`);
    }

    const now = nowUtcIso();
    this.db.exec('BEGIN');
    try {
      this.db
        .prepare(
          `UPDATE scheduled_messages
           SET recipient_jid = ?,
               recipient_label = ?,
               message_type = ?,
               body_text = ?,
               status = ?,
               scheduled_at_utc = ?,
               timezone = ?,
               missed_policy = ?,
               updated_at_utc = ?
           WHERE id = ?`
        )
        .run(
          patch.recipientJid ?? existing.recipientJid,
          patch.recipientLabel ?? existing.recipientLabel,
          patch.messageType ?? existing.messageType,
          patch.bodyText !== undefined ? patch.bodyText : existing.bodyText,
          patch.status ?? existing.status,
          patch.scheduledAtUtc ?? existing.scheduledAtUtc,
          patch.timezone ?? existing.timezone,
          patch.missedPolicy ?? existing.missedPolicy,
          now,
          id
        );

      if (patch.attachmentId) {
        this.linkAttachmentToMessage(patch.attachmentId, id);
      }

      this.addDeliveryLog(id, 'UPDATED', 'Message details updated');
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }

    return this.getMessageById(id)!;
  }

  deleteMessage(id: string): AttachmentRecord | null {
    const attachment = this.getAttachmentByMessageId(id);
    const res = this.db.prepare('DELETE FROM scheduled_messages WHERE id = ?').run(id);
    if (res.changes === 0) {
      throw new Error('Message not found');
    }
    return attachment;
  }

  findDueMessageIds(nowIso: string): string[] {
    const rows = this.db
      .prepare(
        `SELECT id
         FROM scheduled_messages
         WHERE status = 'SCHEDULED'
           AND (
             (next_retry_at_utc IS NULL AND scheduled_at_utc <= ?)
             OR (next_retry_at_utc IS NOT NULL AND next_retry_at_utc <= ?)
           )
         ORDER BY scheduled_at_utc ASC`
      )
      .all(nowIso, nowIso) as Array<{ id: string }>;

    return rows.map((r) => r.id);
  }

  claimMessageAtomically(id: string, nowIso: string): boolean {
    const res = this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'QUEUED', updated_at_utc = ?
         WHERE id = ?
           AND status = 'SCHEDULED'
           AND (
             (next_retry_at_utc IS NULL AND scheduled_at_utc <= ?)
             OR (next_retry_at_utc IS NOT NULL AND next_retry_at_utc <= ?)
           )`
      )
      .run(nowIso, id, nowIso, nowIso);

    if (Number(res.changes) === 1) {
      this.addDeliveryLog(id, 'CLAIMED', 'Atomically claimed for dispatch');
      return true;
    }
    return false;
  }

  forceQueueNow(id: string, nowIso: string): ScheduledMessageRecord {
    const res = this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'QUEUED', next_retry_at_utc = NULL, updated_at_utc = ?
         WHERE id = ? AND status IN ('DRAFT', 'SCHEDULED', 'FAILED', 'MISSED')`
      )
      .run(nowIso, id);
    if (Number(res.changes) === 0) {
      throw new Error('Message cannot be dispatched immediately from its current state');
    }
    this.addDeliveryLog(id, 'CLAIMED', 'Immediate dispatch requested by user');
    return this.getMessageById(id)!;
  }

  retryMessage(id: string, nowIso: string): ScheduledMessageRecord {
    const res = this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'SCHEDULED',
             attempt_count = 0,
             next_retry_at_utc = NULL,
             last_error = NULL,
             scheduled_at_utc = ?,
             updated_at_utc = ?
         WHERE id = ? AND status IN ('FAILED', 'MISSED')`
      )
      .run(nowIso, nowIso, id);
    if (Number(res.changes) === 0) {
      throw new Error('Only FAILED or MISSED messages can be retried');
    }
    this.addDeliveryLog(id, 'RETRY_SCHEDULED', 'Manual retry triggered by user');
    return this.getMessageById(id)!;
  }

  cancelMessage(id: string, nowIso: string): ScheduledMessageRecord {
    const res = this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'CANCELLED', updated_at_utc = ?
         WHERE id = ? AND status IN ('DRAFT', 'SCHEDULED')`
      )
      .run(nowIso, id);
    if (Number(res.changes) === 0) {
      throw new Error('Only DRAFT or SCHEDULED messages can be cancelled');
    }
    this.addDeliveryLog(id, 'CANCELLED', 'Cancelled by user');
    return this.getMessageById(id)!;
  }

  markSending(id: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'SENDING', attempt_count = attempt_count + 1, updated_at_utc = ?
         WHERE id = ?`
      )
      .run(nowIso, id);
    this.addDeliveryLog(id, 'ATTEMPT_STARTED', 'Sending via WhatsApp provider');
  }

  markSent(id: string, providerMessageId: string, sentAtUtc: string): void {
    this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'SENT',
             provider_message_id = ?,
             last_error = NULL,
             next_retry_at_utc = NULL,
             sent_at_utc = ?,
             updated_at_utc = ?
         WHERE id = ?`
      )
      .run(providerMessageId, sentAtUtc, sentAtUtc, id);
    this.addDeliveryLog(id, 'SENT', `Provider ID: ${providerMessageId}`);
  }

  scheduleRetry(id: string, nextRetryAtUtc: string, errorMsg: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'SCHEDULED',
             next_retry_at_utc = ?,
             last_error = ?,
             updated_at_utc = ?
         WHERE id = ?`
      )
      .run(nextRetryAtUtc, errorMsg, nowIso, id);
    this.addDeliveryLog(id, 'RETRY_SCHEDULED', `Next retry at ${nextRetryAtUtc}: ${errorMsg}`);
  }

  markFailed(id: string, errorMsg: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'FAILED',
             next_retry_at_utc = NULL,
             last_error = ?,
             updated_at_utc = ?
         WHERE id = ?`
      )
      .run(errorMsg, nowIso, id);
    this.addDeliveryLog(id, 'FAILED', errorMsg);
  }

  markMissed(id: string, reason: string, nowIso: string): void {
    this.db
      .prepare(
        `UPDATE scheduled_messages
         SET status = 'MISSED',
             last_error = ?,
             updated_at_utc = ?
         WHERE id = ?`
      )
      .run(reason, nowIso, id);
    this.addDeliveryLog(id, 'MISSED', reason);
  }

  recoverOnStartup(nowIso: string, defaultGraceMinutes: number): string[] {
    const nowDt = DateTime.fromISO(nowIso, { zone: 'utc' });
    const toDispatch: string[] = [];

    // 1. Recover jobs stuck in QUEUED or SENDING from a crash
    const stuckRows = this.db
      .prepare(
        `SELECT * FROM scheduled_messages
         WHERE status IN ('QUEUED', 'SENDING')
         ORDER BY scheduled_at_utc ASC`
      )
      .all() as unknown as RawMessageRow[];

    for (const row of stuckRows) {
      if (row.provider_message_id) {
        this.markSent(row.id, row.provider_message_id, nowIso);
        continue;
      }
      const scheduledDt = DateTime.fromISO(row.scheduled_at_utc, { zone: 'utc' });
      const lateMinutes = nowDt.diff(scheduledDt, 'minutes').minutes;
      if (this.shouldRecoverDispatch(row.missed_policy, lateMinutes, defaultGraceMinutes)) {
        this.db
          .prepare("UPDATE scheduled_messages SET status = 'QUEUED', updated_at_utc = ? WHERE id = ?")
          .run(nowIso, row.id);
        this.addDeliveryLog(row.id, 'RECOVERED_ON_STARTUP', 'Re-queued interrupted job');
        toDispatch.push(row.id);
      } else {
        this.markMissed(
          row.id,
          `Missed while offline (${Math.round(lateMinutes)}m past scheduled time)`,
          nowIso
        );
      }
    }

    // 2. Recover overdue SCHEDULED jobs
    const overdueRows = this.db
      .prepare(
        `SELECT * FROM scheduled_messages
         WHERE status = 'SCHEDULED' AND scheduled_at_utc < ?
         ORDER BY scheduled_at_utc ASC`
      )
      .all(nowIso) as unknown as RawMessageRow[];

    for (const row of overdueRows) {
      const scheduledDt = DateTime.fromISO(row.scheduled_at_utc, { zone: 'utc' });
      const lateMinutes = nowDt.diff(scheduledDt, 'minutes').minutes;
      if (this.shouldRecoverDispatch(row.missed_policy, lateMinutes, defaultGraceMinutes)) {
        const res = this.db
          .prepare(
            "UPDATE scheduled_messages SET status = 'QUEUED', updated_at_utc = ? WHERE id = ? AND status = 'SCHEDULED'"
          )
          .run(nowIso, row.id);
        if (Number(res.changes) === 1) {
          this.addDeliveryLog(
            row.id,
            'RECOVERED_ON_STARTUP',
            `Recovered ${Math.round(lateMinutes)}m late within policy (${row.missed_policy})`
          );
          toDispatch.push(row.id);
        }
      } else {
        this.markMissed(
          row.id,
          `Missed while offline (${Math.round(lateMinutes)}m past scheduled time)`,
          nowIso
        );
      }
    }

    return toDispatch;
  }

  private shouldRecoverDispatch(
    policy: MissedPolicy,
    lateMinutes: number,
    defaultGraceMinutes: number
  ): boolean {
    if (policy === 'ALWAYS_SEND') return true;
    if (policy === 'SKIP') return lateMinutes <= 0.5; // 30s tolerance
    const grace = defaultGraceMinutes > 0 ? defaultGraceMinutes : 15;
    return lateMinutes <= grace;
  }

  countSentSince(sinceUtcIso: string): number {
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM scheduled_messages
         WHERE status = 'SENT' AND sent_at_utc >= ?`
      )
      .get(sinceUtcIso) as { cnt: number };
    return Number(row.cnt);
  }

  addDeliveryLog(messageId: string, event: string, detail?: string): void {
    this.db
      .prepare(
        `INSERT INTO delivery_logs (message_id, event, detail, created_at_utc)
         VALUES (?, ?, ?, ?)`
      )
      .run(messageId, event, detail ?? null, nowUtcIso());
  }

  getDeliveryLogs(messageId: string): DeliveryLogRecord[] {
    const rows = this.db
      .prepare(
        `SELECT id, message_id, event, detail, created_at_utc
         FROM delivery_logs
         WHERE message_id = ?
         ORDER BY id ASC`
      )
      .all(messageId) as Array<Record<string, string | number | null>>;

    return rows.map((r) => ({
      id: Number(r.id),
      messageId: String(r.message_id),
      event: String(r.event),
      detail: r.detail ? String(r.detail) : null,
      createdAtUtc: String(r.created_at_utc),
    }));
  }

  upsertSessionState(params: {
    provider: 'baileys' | 'mock';
    status: string;
    phoneNumber: string | null;
    displayName: string | null;
  }): void {
    const now = nowUtcIso();
    const lastConnected = params.status === 'CONNECTED' ? now : null;
    this.db
      .prepare(
        `INSERT INTO whatsapp_sessions (
          id, provider, phone_number, display_name, status, last_connected_at_utc, updated_at_utc
        ) VALUES ('default', ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          provider = excluded.provider,
          phone_number = COALESCE(excluded.phone_number, whatsapp_sessions.phone_number),
          display_name = COALESCE(excluded.display_name, whatsapp_sessions.display_name),
          status = excluded.status,
          last_connected_at_utc = COALESCE(excluded.last_connected_at_utc, whatsapp_sessions.last_connected_at_utc),
          updated_at_utc = excluded.updated_at_utc`
      )
      .run(params.provider, params.phoneNumber, params.displayName, params.status, lastConnected, now);
  }

  private mapAttachment(row: RawAttachmentRow): AttachmentRecord {
    return {
      id: row.id,
      messageId: row.message_id,
      mediaKind: row.media_kind,
      originalFilename: row.original_filename,
      storedPath: row.stored_path,
      mimeType: row.mime_type,
      sizeBytes: Number(row.size_bytes),
      sha256: row.sha256,
      isVoiceNote: Boolean(row.is_voice_note),
      deletedAtUtc: row.deleted_at_utc,
      createdAtUtc: row.created_at_utc,
    };
  }

  private mapMessage(
    row: RawMessageRow,
    attachment: AttachmentRecord | null
  ): ScheduledMessageRecord {
    return {
      id: row.id,
      recipientJid: row.recipient_jid,
      recipientLabel: row.recipient_label,
      messageType: row.message_type,
      bodyText: row.body_text,
      status: row.status,
      scheduledAtUtc: row.scheduled_at_utc,
      timezone: row.timezone,
      missedPolicy: row.missed_policy,
      attemptCount: Number(row.attempt_count),
      maxAttempts: Number(row.max_attempts),
      nextRetryAtUtc: row.next_retry_at_utc,
      providerMessageId: row.provider_message_id,
      lastError: row.last_error,
      sentAtUtc: row.sent_at_utc,
      createdAtUtc: row.created_at_utc,
      updatedAtUtc: row.updated_at_utc,
      attachment,
    };
  }
}
