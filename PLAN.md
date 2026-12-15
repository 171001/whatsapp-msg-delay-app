# WhatsApp Scheduled Messenger — Detailed Engineering Plan

> **Purpose:** A single-purpose, local-first application dedicated exclusively to scheduling and reliably sending WhatsApp text messages, images, videos, documents/files, and audio at exact user-specified dates and times.

---

## 1. Project Overview & Core Principles

This application is intentionally narrow in scope: it does **not** try to be a full chat client, CRM, or bulk marketing platform. Its sole responsibility is to let a user compose a payload (text and/or media), choose a recipient and exact delivery timestamp, and trust that the message will be delivered reliably at that time.

### Design Pillars

1. **Reliability First:** Messages survive app restarts, system reboots, and transient network drops via persistent SQLite storage, atomic job claiming, and startup recovery reconciliation.
2. **Focused UX:** Clean, distraction-free composer and queue timeline—no cluttered inbox views or unrelated social features.
3. **Privacy & Local-First Security:** Message drafts, attachments, contacts cache, and WhatsApp session credentials stay on the user's machine or self-hosted server, encrypted at rest.
4. **Transport Flexibility:** Core scheduling logic is decoupled from the WhatsApp transport behind a `WhatsAppProvider` adapter interface, enabling personal linked-device use today and official Business Cloud API support later without rewriting the scheduler or UI.

---

## 2. WhatsApp Integration Strategy (Critical Architectural Decision)

WhatsApp does not provide a free public API for personal accounts to send messages programmatically. Choosing the transport layer determines compliance, media capabilities, cost, and deployment model.

### Approach Comparison

| Dimension | Linked Device Protocol (`@whiskeysockets/baileys`) | Official WhatsApp Business Cloud API (Meta) | Android Native Accessibility Service |
| :--- | :--- | :--- | :--- |
| **Target Account Type** | Personal & WhatsApp Business accounts | Verified Meta Business accounts (dedicated number) | Personal WhatsApp app on Android |
| **Onboarding** | Scan QR code or enter 8-digit pairing code | Meta Developer App, Business verification, webhook setup | Enable Accessibility permission on Android device |
| **Media Support** | Text, Images, Videos, Documents, Audio, Voice Notes | Text, Images, Videos, Documents, Audio (via Media API) | Dependent on UI automation / Share intents |
| **Group Messaging** | Supported | **Not supported** (1:1 conversations only) | Fragile |
| **Cost** | Free (runs on local machine or cheap VPS) | Free service conversations; per-message fee for marketing/utility templates | Free |
| **24-Hour Session Rule** | None — message any contact or group anytime | Strict 24h customer-care window; outside 24h requires pre-approved templates | None |
| **Reliability & Risk** | High if rate-limited; **unofficial** (carries ToS / ban risk if abused for spam) | Highest (official SLA, zero ban risk for compliant use) | Low (breaks on WhatsApp UI updates, requires unlocked screen) |
| **Recommended Role** | **Default for Personal Use & MVP** | **Commercial / SaaS / Business Upgrade** | Not recommended |

### Chosen Architecture: Adapter Pattern (`WhatsAppProvider`)

We will implement a strict transport abstraction in the backend so the scheduler and UI never depend directly on Baileys or Meta APIs:

```ts
export interface OutboundMedia {
  kind: 'image' | 'video' | 'document' | 'audio';
  filePath: string;
  mimeType: string;
  fileName: string;
  caption?: string;
  ptt?: boolean; // Push-to-talk voice note flag for audio
}

export interface SendMessageInput {
  recipientJid: string; // e.g., "14155552671@s.whatsapp.net" or "1203630...@g.us"
  text?: string;
  media?: OutboundMedia;
}

export interface SendMessageResult {
  providerMessageId: string;
  sentAtUtc: string;
}

export interface WhatsAppProvider {
  readonly name: 'baileys' | 'cloud-api';
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  getStatus(): 'DISCONNECTED' | 'CONNECTING' | 'QR_READY' | 'CONNECTED' | 'ERROR';
  sendMessage(input: SendMessageInput): Promise<SendMessageResult>;
  listContacts(): Promise<Array<{ jid: string; name: string; phone?: string }>>;
  listGroups(): Promise<Array<{ jid: string; subject: string }>>;
}
```

- **MVP Default (`BaileysProvider`):** Connects as a standard Linked Device (up to 4 linked devices per WhatsApp account), requires no Meta business approval, supports groups and arbitrary free-form messages, and works while the user's phone is offline.
- **Future Drop-In (`CloudApiProvider`):** Implements the same interface for commercial/business deployments using Meta's Graph API and Media Upload endpoint.

> [!WARNING]
> **Terms of Service & Anti-Ban Note:** Using an unofficial WhatsApp Web/Linked Device library (`Baileys`) violates WhatsApp's Terms of Service if used for unsolicited bulk messaging or automation abuse. For personal scheduling (low volume, known contacts/groups), risk is minimized by enforcing serialized queues, randomized send delays, and strict daily/hourly rate caps.

---

## 3. Core Features & User Flows

### 3.1 WhatsApp Account Linking & Session Health
- **Onboarding:** User opens the app and sees a connection banner. Clicking **Link WhatsApp** generates a live QR code (or optional 8-digit phone-number pairing code).
- **Session Persistence:** Auth credentials (`creds` and Signal keys) are persisted locally and encrypted at rest so the user does not need to re-scan on restarts.
- **Health Monitoring:** Top-bar status indicator (`Connected`, `Reconnecting...`, `QR Required`, `Disconnected`) updated in real time, plus a **Unlink / Reset Session** action.

### 3.2 Message & Media Composer
- **Recipient Selector:**
  - Searchable dropdown populated from synced WhatsApp contacts and groups.
  - Manual E.164 phone number entry (auto-normalized and validated before scheduling, e.g., `+91 98765 43210` -> `919876543210@s.whatsapp.net`).
  - Optional multi-recipient selection that expands into staggered individual scheduled jobs (e.g., +3–5 seconds apart) for safety.
- **Supported Payloads:**
  - **Text:** Supports WhatsApp formatting (`*bold*`, `_italic_`, `~strikethrough~`, `` `monospace` ``) with a live preview.
  - **Images:** `JPG`, `PNG`, `WebP` (up to 16 MB) with optional caption and thumbnail preview.
  - **Videos:** `MP4` / `3GP` (up to 16 MB standard media, or sent as document up to 100 MB) with optional caption.
  - **Documents / Files:** `PDF`, `DOCX`, `XLSX`, `ZIP`, `TXT`, etc. (up to 100 MB; configurable up to WhatsApp's 2 GB document cap) preserving original filename and optional caption.
  - **Audio / Voice Notes:** `MP3`, `OGG/Opus`, `M4A`, `WAV` with toggle between standard audio file and Voice Note (`ptt: true`).
- **Validation Rules:** Strict magic-byte MIME verification, file-size checks prior to saving, and clear inline validation errors.

### 3.3 Scheduling & Timezone Controls
- **Exact Date & Time Picker:** Displays the user's detected IANA timezone (e.g., `Asia/Kolkata`) alongside an explicit timezone selector.
- **UTC Normalization:** All timestamps are converted to and stored in UTC (`scheduled_at_utc`) while retaining the original `timezone` string for UI display and DST-safe recurrence.
- **Quick Presets:** One-click chips such as `In 15 min`, `In 1 hour`, `Tonight 8:00 PM`, `Tomorrow 9:00 AM`.
- **Recurring Schedules (Phase 4):** Optional `DAILY`, `WEEKLY`, `MONTHLY`, or custom cron expression (e.g., every weekday at 09:00 in the user's local timezone).

### 3.4 Dashboard & Queue Management
- **Tabbed Queue Views:** `Upcoming (Scheduled)`, `Sent`, `Failed`, `Missed`, `Drafts`, and `Cancelled`.
- **Message Actions:**
  - **Edit** (text, media, recipient, or scheduled time) while in `DRAFT` or `SCHEDULED`.
  - **Send Now** (triggers immediate dispatch via the queue).
  - **Duplicate** (clones payload into composer for quick rescheduling).
  - **Retry** (re-queues `FAILED` or `MISSED` messages).
  - **Cancel / Delete** (cancels pending schedules and cleans up unreferenced attachments).
- **Real-Time Updates:** UI automatically reflects state transitions (`SCHEDULED -> QUEUED -> SENDING -> SENT/FAILED`) without manual page refreshes.

### 3.5 Missed-Schedule & Notification Policies
- **Grace Window Policy:** Each message (with a global default in Settings) defines what happens if the app or computer was turned off past `scheduled_at_utc`:
  - `SEND_IF_WITHIN_GRACE` *(default: 15 minutes)*: Auto-send immediately on recovery if within the grace window; otherwise mark `MISSED`.
  - `ALWAYS_SEND`: Send as soon as the app comes back online, regardless of delay.
  - `SKIP`: Immediately mark `MISSED` if the scheduled time passed while offline.
- **Notifications:** In-app toast notifications + optional native OS desktop notifications on `SENT`, `FAILED`, `MISSED`, or unexpected WhatsApp session disconnection.

---

## 4. System Architecture & Tech Stack

### Architecture Diagram

```mermaid
flowchart TD
    UI["Web / Desktop UI (React + TypeScript)"]
    API["REST API + SSE Event Stream (Fastify)"]
    SCHED["Scheduler & Dispatch Worker (Polling + Recovery)"]
    QUEUE["Serialized Send Queue (Rate Limiter + Jitter)"]
    ADAPTER["WhatsAppProvider Interface"]
    BAILEYS["BaileysProvider (Linked Device)"]
    CLOUD["CloudApiProvider (Optional Meta API)"]
    DB["SQLite Database (WAL Mode)"]
    FS["Local Attachment Vault (./data/uploads)"]

    UI <-->|"HTTP JSON + SSE"| API
    API -->|"Read / Write Jobs"| DB
    API -->|"Stream Uploads"| FS
    SCHED -->|"Poll Due Jobs & Claim Atomically"| DB
    SCHED -->|"Enqueue Claimed Jobs"| QUEUE
    QUEUE -->|"Send Text / Media"| ADAPTER
    QUEUE -->|"Read Attachment Stream"| FS
    ADAPTER --> BAILEYS
    ADAPTER -.->|"Optional Future Adapter"| CLOUD
    BAILEYS -->|"Emit QR / Status / Delivery Events"| API
    SCHED -->|"Emit Job State Updates"| API
```

### Recommended Tech Stack

| Layer | Choice | Rationale |
| :--- | :--- | :--- |
| **Frontend** | React 19 + TypeScript + Vite + Tailwind CSS + shadcn/ui | Fast, clean SPA with strong typing, accessible date/time components, and instant media previews |
| **Backend & Worker** | Node.js (LTS 22+) + TypeScript + Fastify | Single-language stack; Baileys runs natively in Node.js; Fastify supports fast multipart streaming and SSE |
| **ORM & Database** | Drizzle ORM + `better-sqlite3` (WAL mode) | Zero-setup local persistence, synchronous atomic transactions, easy migration path to PostgreSQL later |
| **WhatsApp Engine** | `@whiskeysockets/baileys` + `pino` + `qrcode` | Mature open-source WhatsApp Web multi-device protocol implementation |
| **Time & Recurrence** | `luxon` + `cron-parser` | Accurate IANA timezone conversions, DST handling, and recurring next-run calculations |
| **Packaging / Hosting** | **Option A:** Docker Compose (24/7 VPS / Raspberry Pi / Home Server)<br>**Option B:** Electron / Tauri Desktop App with System Tray | Docker guarantees 24/7 uptime even if the user's laptop sleeps; Desktop wrapper offers one-click local install with auto-start on login |

---

## 5. Database Schema & Message Lifecycle State Machine

### 5.1 Core Tables (SQLite)

#### `whatsapp_sessions`
Stores active account metadata and encrypted auth state references.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | `'default'` (supports future multi-account) |
| `provider` | `TEXT` | `NOT NULL` | `'baileys'` or `'cloud-api'` |
| `phone_number` | `TEXT` | `NULLABLE` | Connected WhatsApp number |
| `display_name` | `TEXT` | `NULLABLE` | Account push name |
| `status` | `TEXT` | `NOT NULL` | `DISCONNECTED`, `QR_READY`, `CONNECTED`, `ERROR` |
| `encrypted_auth_blob` | `BLOB` | `NULLABLE` | AES-256-GCM encrypted session state |
| `last_connected_at_utc` | `TEXT` | `NULLABLE` | ISO-8601 UTC timestamp |
| `updated_at_utc` | `TEXT` | `NOT NULL` | ISO-8601 UTC timestamp |

#### `contacts_cache`
Local searchable index of synced WhatsApp contacts and groups.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `jid` | `TEXT` | `PRIMARY KEY` | WhatsApp JID (`...@s.whatsapp.net` or `...@g.us`) |
| `kind` | `TEXT` | `NOT NULL` | `'contact'` or `'group'` |
| `name` | `TEXT` | `NOT NULL` | Contact display name or group subject |
| `phone_e164` | `TEXT` | `NULLABLE` | Normalized E.164 number for 1:1 contacts |
| `synced_at_utc` | `TEXT` | `NOT NULL` | Last sync timestamp |

#### `scheduled_messages`
Primary job table driving the scheduler and UI dashboard.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `recipient_jid` | `TEXT` | `NOT NULL` | Target WhatsApp JID |
| `recipient_label` | `TEXT` | `NOT NULL` | Snapshot of contact/group name or phone |
| `message_type` | `TEXT` | `NOT NULL` | `TEXT`, `IMAGE`, `VIDEO`, `DOCUMENT`, `AUDIO` |
| `body_text` | `TEXT` | `NULLABLE` | Message body or media caption |
| `status` | `TEXT` | `NOT NULL` | Current lifecycle state (see state diagram) |
| `scheduled_at_utc` | `TEXT` | `NOT NULL` | Target dispatch time in UTC ISO-8601 |
| `timezone` | `TEXT` | `NOT NULL` | User's IANA timezone (e.g., `'Asia/Kolkata'`) |
| `recurrence_rule` | `TEXT` | `NULLABLE` | Optional cron / RRULE string |
| `missed_policy` | `TEXT` | `NOT NULL DEFAULT 'GRACE_15M'` | `GRACE_15M`, `ALWAYS_SEND`, `SKIP` |
| `attempt_count` | `INTEGER` | `NOT NULL DEFAULT 0` | Number of send attempts made |
| `max_attempts` | `INTEGER` | `NOT NULL DEFAULT 3` | Max transient retry attempts |
| `next_retry_at_utc` | `TEXT` | `NULLABLE` | Backoff timestamp for retries |
| `provider_message_id` | `TEXT` | `NULLABLE` | WhatsApp stanza/message ID once sent |
| `last_error` | `TEXT` | `NULLABLE` | Human-readable failure reason |
| `sent_at_utc` | `TEXT` | `NULLABLE` | Actual completion timestamp |
| `created_at_utc` | `TEXT` | `NOT NULL` | Creation timestamp |
| `updated_at_utc` | `TEXT` | `NOT NULL` | Last state transition timestamp |

**Indexes:**
- `idx_scheduled_due ON scheduled_messages(status, scheduled_at_utc)` — makes 1-second/5-second scheduler polling O(log N).
- `idx_scheduled_retry ON scheduled_messages(status, next_retry_at_utc)` — fast lookup for retryable failures.

#### `attachments`
Metadata for local media/files linked to a scheduled message.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` | `PRIMARY KEY` | UUID v4 |
| `message_id` | `TEXT` | `REFERENCES scheduled_messages(id) ON DELETE CASCADE` | Owning message |
| `media_kind` | `TEXT` | `NOT NULL` | `image`, `video`, `document`, `audio` |
| `original_filename` | `TEXT` | `NOT NULL` | Shown to recipient for documents |
| `stored_path` | `TEXT` | `NOT NULL` | Safe UUID-based relative path inside vault |
| `mime_type` | `TEXT` | `NOT NULL` | Verified MIME type |
| `size_bytes` | `INTEGER` | `NOT NULL` | File size in bytes |
| `sha256` | `TEXT` | `NOT NULL` | Integrity checksum verified before send |
| `is_voice_note` | `INTEGER` | `NOT NULL DEFAULT 0` | Boolean for audio PTT mode |
| `deleted_at_utc` | `TEXT` | `NULLABLE` | Populated if auto-cleaned post-send |

#### `delivery_logs`
Append-only audit trail for debugging and user transparency.

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `INTEGER` | `PRIMARY KEY AUTOINCREMENT` | Sequential log ID |
| `message_id` | `TEXT` | `NOT NULL REFERENCES scheduled_messages(id) ON DELETE CASCADE` | Target message |
| `event` | `TEXT` | `NOT NULL` | `CREATED`, `CLAIMED`, `ATTEMPT_STARTED`, `SENT`, `RETRY_SCHEDULED`, `FAILED`, `MISSED`, `CANCELLED` |
| `detail` | `TEXT` | `NULLABLE` | Error stack, delay reason, or provider response |
| `created_at_utc` | `TEXT` | `NOT NULL` | Timestamp |

### 5.2 Message Lifecycle State Machine

```mermaid
stateDiagram-v2
    [*] --> DRAFT: Save without time
    [*] --> SCHEDULED: Schedule with target time
    DRAFT --> SCHEDULED: Set target time
    SCHEDULED --> QUEUED: Due time reached (atomic claim)
    SCHEDULED --> MISSED: Startup recovery past grace window
    SCHEDULED --> CANCELLED: User cancels
    QUEUED --> SENDING: Dequeued by send worker
    SENDING --> SENT: Provider confirms dispatch
    SENDING --> SCHEDULED: Transient error (retry backoff)
    SENDING --> FAILED: Max retries or permanent error
    FAILED --> SCHEDULED: User clicks Retry
    MISSED --> SCHEDULED: User reschedules
    MISSED --> QUEUED: User clicks Send Now
    SENT --> [*]
    CANCELLED --> [*]
```

---

## 6. Scheduling & Dispatch Engine (Reliability & Edge Cases)

### 6.1 Timezone & Daylight Saving Time (DST) Safety
- The UI captures local date/time + IANA timezone (e.g., `2026-03-29T09:00` in `Europe/London`) and computes `scheduled_at_utc` using `luxon`.
- For recurring messages (`recurrence_rule`), the next occurrence is always computed in the stored `timezone` first and then converted to UTC, ensuring a "9:00 AM daily" message stays at 9:00 AM local time across DST transitions.

### 6.2 Atomic Claiming & Idempotency
- The scheduler ticks every **5 seconds** (plus an immediate wake trigger when a new message is scheduled or `Send Now` is clicked).
- To prevent duplicate sends across overlapping ticks or worker restarts, jobs are claimed with an atomic SQL update inside a transaction:
  ```sql
  UPDATE scheduled_messages
  SET status = 'QUEUED', updated_at_utc = ?
  WHERE id = ? AND status = 'SCHEDULED' AND scheduled_at_utc <= ?;
  ```
- Only if `changes === 1` is the job pushed onto the in-memory serialized send queue.

### 6.3 Crash & Reboot Recovery
On server startup, before the regular scheduler loop starts:
1. **Stuck `SENDING` / `QUEUED` Jobs:** Any job left in `QUEUED` or `SENDING` from an abrupt crash is inspected. If `provider_message_id` is null, it is treated according to `missed_policy` (or retried if within grace window) and logged as `RECOVERED_ON_STARTUP`.
2. **Overdue `SCHEDULED` Jobs:** Jobs where `scheduled_at_utc < now_utc` are evaluated against `missed_policy`:
   - Within grace window (e.g., `<= 15 minutes` late) or `ALWAYS_SEND` -> queued immediately in chronological order.
   - Outside grace window -> transitioned to `MISSED`, notification emitted, awaiting user action.

### 6.4 Rate Limiting & Anti-Ban Safeguards
- **Serialized Dispatch:** All outbound sends pass through a single FIFO queue (`concurrency = 1`) so WhatsApp never receives bursts of parallel media uploads.
- **Human-Like Jitter:** Insert a randomized **2–5 second** delay between consecutive messages.
- **Presence Simulation (Optional):** Send `composing` (for text) or `recording` (for voice notes) presence briefly (1–2s) before dispatch.
- **Safety Caps:** Configurable daily/hourly send ceilings (default e.g., 30/hour, 150/day) with a warning in the UI if exceeded.

### 6.5 Retry & Error Classification
- **Transient Errors** (socket disconnected, network timeout, WhatsApp stream restart): Retry with exponential backoff (`30s`, `2m`, `10m`) up to `max_attempts` (default `3`). If WhatsApp is disconnected, pause queue dispatch and auto-resume upon `CONNECTED` event.
- **Permanent Errors** (number not registered on WhatsApp, attachment file missing or SHA-256 mismatch, unsupported media format): Immediately mark `FAILED` with an actionable error message—do not waste retries.

### 6.6 Attachment Storage & Cleanup
- Files are streamed directly to `./data/uploads/<uuid>` using Fastify multipart streaming (avoiding buffering large videos/documents in RAM).
- SHA-256 hash is computed during upload and re-verified before transmission.
- A daily cleanup job removes uploaded files belonging to `SENT` or `CANCELLED` messages older than a user-configured retention period (e.g., 7 days or `keep forever`), marking `deleted_at_utc` in `attachments`.

---

## 7. API & Real-Time Event Contract

### REST Endpoints

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/health` | Server health, DB status, and worker state |
| `GET /api/whatsapp/status` | Current WhatsApp connection state, linked phone/name, and active QR if `QR_READY` |
| `POST /api/whatsapp/connect` | Initiate connection / generate QR or pairing code |
| `POST /api/whatsapp/disconnect` | Disconnect or unlink WhatsApp session (`?wipe=true` clears keys) |
| `GET /api/contacts?q=...` | Search synced contacts and groups |
| `POST /api/contacts/sync` | Force refresh of contacts/groups cache from active provider |
| `POST /api/attachments` | Stream-upload an image, video, document, or audio file; returns `attachmentId` + metadata |
| `GET /api/attachments/:id` | Stream attachment preview/download for the UI |
| `GET /api/messages?status=...` | List scheduled, sent, failed, missed, or draft messages with pagination |
| `POST /api/messages` | Create a new scheduled message (or draft) |
| `PATCH /api/messages/:id` | Update recipient, text, attachment, or scheduled time (`DRAFT` / `SCHEDULED` only) |
| `POST /api/messages/:id/send-now` | Override schedule and dispatch immediately |
| `POST /api/messages/:id/retry` | Re-queue a `FAILED` or `MISSED` message |
| `POST /api/messages/:id/cancel` | Cancel a `SCHEDULED` message |
| `DELETE /api/messages/:id` | Permanently delete message record and unreferenced attachment |
| `GET /api/settings` / `PATCH /api/settings` | Read/update global grace window, jitter, retention days, and rate caps |

### Real-Time Server-Sent Events (`GET /api/events`)

| Event Name | Payload Summary |
| :--- | :--- |
| `whatsapp:qr` | `{ qrDataUrl: string, expiresAtUtc: string }` |
| `whatsapp:status` | `{ status: string, phoneNumber?: string, displayName?: string, error?: string }` |
| `message:updated` | `{ id: string, status: string, sentAtUtc?: string, lastError?: string }` |
| `notification` | `{ level: 'info' \| 'success' \| 'warning' \| 'error', title: string, body: string }` |

---

## 8. Security, Privacy & Compliance

1. **Session Encryption at Rest:** Encrypt `whatsapp_sessions` auth keys using AES-256-GCM with a key stored in an environment variable (`APP_ENCRYPTION_KEY`) or OS keychain (for Desktop mode).
2. **Network Binding & Auth:** Bind Fastify to `127.0.0.1` by default for local use. If exposed on LAN or a VPS (`0.0.0.0`), require an authentication PIN/password + signed session cookie/JWT and recommend HTTPS via reverse proxy (Caddy/Nginx).
3. **Upload Hardening:** Never trust client-supplied MIME types or filenames on disk; inspect magic bytes (`file-type`), enforce size caps per media category, store files under generated UUIDs (`path.basename` sanitization), and serve downloads with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
4. **No Plaintext Secrets in Logs:** Redact auth keys, tokens, and message bodies from production `pino` logs by default.

---

## 9. Recommended Project Directory Structure

```text
Msg Delay App/
├── package.json                  # Workspace scripts (dev, build, test, lint)
├── tsconfig.base.json
├── docker-compose.yml            # Self-hosted 24/7 deployment with persistent ./data volume
├── .env.example
├── src/
│   ├── shared/                   # Shared TypeScript types, Zod schemas, constants
│   │   ├── message-types.ts
│   │   └── validation.ts
│   ├── server/
│   │   ├── index.ts              # Fastify bootstrap, startup recovery, graceful shutdown
│   │   ├── config.ts             # Env & runtime configuration
│   │   ├── db/
│   │   │   ├── client.ts         # SQLite (WAL) connection
│   │   │   ├── schema.ts         # Drizzle ORM schema
│   │   │   └── migrations/
│   │   ├── providers/
│   │   │   ├── types.ts          # WhatsAppProvider interface
│   │   │   ├── baileys-provider.ts
│   │   │   └── mock-provider.ts  # Deterministic provider for automated tests
│   │   ├── scheduler/
│   │   │   ├── engine.ts         # Polling loop, atomic claim, startup recovery
│   │   │   ├── send-queue.ts     # Serialized FIFO queue + jitter + rate limiter
│   │   │   ├── recurrence.ts     # DST-safe next-run calculation
│   │   │   └── cleanup.ts        # Retention cleanup for old attachments
│   │   ├── routes/
│   │   │   ├── whatsapp.ts
│   │   │   ├── contacts.ts
│   │   │   ├── attachments.ts
│   │   │   ├── messages.ts
│   │   │   └── events.ts         # SSE stream
│   │   └── utils/
│   │       ├── crypto.ts         # AES-256-GCM session encryption & SHA-256
│   │       └── media-validator.ts
│   └── client/                   # React + Vite + Tailwind + shadcn/ui
│       ├── index.html
│       └── src/
│           ├── App.tsx
│           ├── api/              # Typed API client + SSE hook
│           ├── components/
│           │   ├── ConnectionCard.tsx
│           │   ├── ComposerForm.tsx
│           │   ├── RecipientPicker.tsx
│           │   ├── MediaDropzone.tsx
│           │   ├── SchedulePicker.tsx
│           │   └── QueueTable.tsx
│           └── pages/
│               ├── Dashboard.tsx
│               └── Settings.tsx
└── tests/
    ├── unit/
    └── integration/
```

---

## 10. Phased Implementation Roadmap

### Phase 1 — Foundation & WhatsApp Account Linking
- Initialize Node.js + TypeScript + Fastify + Vite React monorepo/workspace.
- Set up Drizzle ORM with SQLite (`WAL` mode) and run initial migrations.
- Define `WhatsAppProvider` interface and implement `BaileysProvider` (QR generation, pairing code, reconnect logic, encrypted auth persistence).
- Build minimal Connection UI (`GET /api/whatsapp/status`, QR modal, SSE status updates) and verify sending an immediate test text message.

### Phase 2 — Scheduling Engine & Text Messages
- Implement `scheduler/engine.ts` (5-second poll, atomic SQL claiming, startup recovery for overdue/stuck jobs) and `scheduler/send-queue.ts` (jitter + exponential backoff).
- Build `messages` REST CRUD + `send-now`, `retry`, `cancel` endpoints.
- Implement Composer UI (manual phone validation + date/time picker with explicit timezone & quick presets) and Queue Dashboard tabs (`Upcoming`, `Sent`, `Failed`, `Missed`).

### Phase 3 — Images, Videos, Documents/Files & Audio
- Implement streaming `POST /api/attachments` upload with magic-byte MIME validation, size limits, and SHA-256 checksums.
- Extend `BaileysProvider.sendMessage` to handle `image`, `video`, `document` (preserving `original_filename`), and `audio` (including `ptt: true` voice notes) with captions.
- Build `MediaDropzone` UI with image/video/audio previews, file chips, and caption support.
- Add automated post-send retention cleanup job.

### Phase 4 — UX Polish, Recurrence & Packaging
- Sync and index WhatsApp contacts and groups into `contacts_cache` with fast search in `RecipientPicker`.
- Add recurring schedules (`DAILY`, `WEEKLY`, `MONTHLY`, custom cron) with DST-safe next-occurrence generation on `SENT`.
- Add desktop OS notifications, configurable rate-limit/grace-window Settings page, and production packaging (`Dockerfile` + `docker-compose.yml` for 24/7 self-hosting, plus optional Electron/Tauri system tray wrapper).

### Phase 5 (Optional) — Official Business Cloud API Adapter
- Implement `CloudApiProvider` (Meta Graph API + Media Upload endpoint + Webhook receiver for delivery receipts) for users who want official API compliance or commercial deployment.

---

## 11. Testing & Verification Strategy

### 11.1 Unit Tests (`Vitest`)
- **Timezone & DST Math:** Verify `scheduled_at_utc` conversion and recurring schedule generation across spring-forward and fall-back DST boundaries.
- **State Machine & Backoff:** Verify valid/invalid status transitions and exponential backoff intervals.
- **Media Validation:** Verify magic-byte detection rejects spoofed extensions (e.g., `.exe` renamed to `.png`) and enforces per-type size limits.
- **Phone Normalization:** Verify E.164 formatting and WhatsApp JID construction.

### 11.2 Integration Tests (with `MockWhatsAppProvider`)
- **End-to-End Scheduling:** Create a message scheduled 2 seconds in the future -> verify atomic claim -> verify `MockWhatsAppProvider.sendMessage` called **exactly once** -> verify `SENT` status and `delivery_logs`.
- **Crash & Reboot Recovery:** Seed DB with overdue `SCHEDULED` jobs (one inside grace window, one outside) and a stuck `SENDING` job -> run startup recovery -> verify grace-window job dispatches and expired job transitions to `MISSED`.
- **Retry Handling:** Configure `MockWhatsAppProvider` to throw transient errors twice and succeed on attempt 3 -> verify backoff timestamps and final `SENT` state.
- **Cleanup Job:** Verify attachments for expired `SENT` messages are removed from disk and marked `deleted_at_utc`.

### 11.3 Manual End-to-End Verification Checklist
1. Scan QR code from a secondary/test WhatsApp account and confirm `CONNECTED` status persists across server restarts.
2. Schedule a text message 1 minute ahead and verify delivery within +/- 5 seconds of target time.
3. Schedule an image with caption, a video with caption, a PDF document (verifying original filename on recipient phone), and a voice note.
4. Stop the server while a message is scheduled for 2 minutes out; restart 5 minutes later (within 15-minute grace window) and confirm automatic recovery dispatch.
5. Repeat with a 20-minute delay and confirm the message is safely marked `MISSED` instead of unexpectedly firing late.
