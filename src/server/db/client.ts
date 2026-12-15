import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  runMigrations(db);
  return db;
}

export function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS whatsapp_sessions (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      phone_number TEXT,
      display_name TEXT,
      status TEXT NOT NULL,
      last_connected_at_utc TEXT,
      updated_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS contacts_cache (
      jid TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      phone_e164 TEXT,
      synced_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scheduled_messages (
      id TEXT PRIMARY KEY,
      recipient_jid TEXT NOT NULL,
      recipient_label TEXT NOT NULL,
      message_type TEXT NOT NULL,
      body_text TEXT,
      status TEXT NOT NULL,
      scheduled_at_utc TEXT NOT NULL,
      timezone TEXT NOT NULL,
      missed_policy TEXT NOT NULL DEFAULT 'GRACE_15M',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_retry_at_utc TEXT,
      provider_message_id TEXT,
      last_error TEXT,
      sent_at_utc TEXT,
      created_at_utc TEXT NOT NULL,
      updated_at_utc TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_scheduled_due
      ON scheduled_messages(status, scheduled_at_utc);

    CREATE INDEX IF NOT EXISTS idx_scheduled_retry
      ON scheduled_messages(status, next_retry_at_utc);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT REFERENCES scheduled_messages(id) ON DELETE CASCADE,
      media_kind TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      stored_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      is_voice_note INTEGER NOT NULL DEFAULT 0,
      deleted_at_utc TEXT,
      created_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS delivery_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message_id TEXT NOT NULL REFERENCES scheduled_messages(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      detail TEXT,
      created_at_utc TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      id TEXT PRIMARY KEY,
      grace_window_minutes INTEGER NOT NULL DEFAULT 15,
      min_jitter_ms INTEGER NOT NULL DEFAULT 2000,
      max_jitter_ms INTEGER NOT NULL DEFAULT 5000,
      hourly_send_cap INTEGER NOT NULL DEFAULT 30,
      daily_send_cap INTEGER NOT NULL DEFAULT 150,
      attachment_retention_days INTEGER NOT NULL DEFAULT 7,
      updated_at_utc TEXT NOT NULL
    );
  `);
}
