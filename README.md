# WhatsApp Scheduled Messenger

A single-purpose, local-first web application to schedule and reliably send WhatsApp **text messages, images, videos, documents/files, and audio/voice notes** at exact user-specified times.

See [PLAN.md](./PLAN.md) for the full architecture and roadmap.

## Quick Start

```bash
npm install
npm run dev
```

- Frontend UI: `http://localhost:5173`
- Backend API: `http://127.0.0.1:3001`

To preview without linking a real WhatsApp account, set `WHATSAPP_PROVIDER=mock` in `.env` (or environment variables).

## Features

- **WhatsApp Account Linking:** Link via QR code using the Linked Device protocol (`@whiskeysockets/baileys`) with persistent local auth state.
- **Rich Payloads:** Schedule Text, Images (`JPG`/`PNG`/`WebP`), Videos (`MP4`/`3GP`), Documents (`PDF`/`DOCX`/`ZIP`/etc. up to 100 MB), and Audio / Voice Notes (`PTT`).
- **Timezone-Safe Scheduling:** Explicit IANA timezone handling stored in UTC, with quick presets (`+5m`, `+15m`, `+1h`, `Tomorrow 9 AM`).
- **Crash & Reboot Recovery:** Built-in SQLite (`node:sqlite` WAL mode) persistence with atomic claiming, configurable missed-schedule grace window, and exponential backoff retries.
- **Anti-Ban Safeguards:** Serialized FIFO send queue with randomized jitter and configurable hourly/daily send caps.

## Scripts

- `npm run dev` — Start Fastify backend + Vite React frontend
- `npm run build` — Build server (`dist/server`) and client (`dist/client`)
- `npm start` — Run production server (serves built client + API on port `3001`)
- `npm test` — Run unit and integration tests (`Vitest`)
- `npm run typecheck` — Run TypeScript typechecking

## Docker (24/7 Self-Hosted)

```bash
docker compose up -d --build
```

## Android App (GitHub Releases / GitHub Store / Komi Store / Obtainium)

A standalone native Kotlin Android app lives in [`android/`](./android/) and uses `AlarmManager` + an Accessibility auto-send service so it works directly on your phone without a server.

### Download & Install
1. Open the repository's **Releases** page (or add `https://github.com/171001/whatsapp-msg-delay-app` in **GitHub Store**, **Komi Store**, or **Obtainium**).
2. Download and install the signed `whatsapp-scheduler-v*.apk`.
3. Open **WA Scheduler** and enable:
   - **Accessibility Auto-Send** (`Settings -> Accessibility -> WA Scheduler Auto-Send`)
   - **Exact Alarm Timing** (Android 12+)
   - **Notifications** (Android 13+)
4. Keep your phone screen unlocked at the scheduled send time so WhatsApp can auto-dispatch the queued message.
