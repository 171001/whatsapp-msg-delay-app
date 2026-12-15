import fs from 'node:fs/promises';
import path from 'node:path';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  type AnyMessageContent,
  type WASocket,
} from '@whiskeysockets/baileys';
import { Boom } from '@hapi/boom';
import pino from 'pino';
import QRCode from 'qrcode';
import type { WhatsAppStatus, WhatsAppStatusPayload } from '../../shared/types.js';
import { nowUtcIso } from '../utils/time.js';
import {
  ProviderPermanentError,
  ProviderTransientError,
  type ProviderContact,
  type SendMessageInput,
  type SendMessageResult,
  type WhatsAppProvider,
} from './types.js';

export class BaileysProvider implements WhatsAppProvider {
  readonly name = 'baileys' as const;

  private sock: WASocket | null = null;
  private status: WhatsAppStatus = 'DISCONNECTED';
  private qrDataUrl: string | null = null;
  private phoneNumber: string | null = null;
  private displayName: string | null = null;
  private lastError: string | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private manualDisconnect = false;
  private listeners = new Set<(payload: WhatsAppStatusPayload) => void>();
  private knownContacts = new Map<string, ProviderContact>();

  constructor(
    private readonly authDir: string,
    private readonly logLevel: string = 'warn'
  ) {}

  getStatus(): WhatsAppStatusPayload {
    return {
      provider: this.name,
      status: this.status,
      phoneNumber: this.phoneNumber,
      displayName: this.displayName,
      qrDataUrl: this.qrDataUrl,
      lastError: this.lastError,
    };
  }

  onStatusChange(listener: (payload: WhatsAppStatusPayload) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitStatus(): void {
    const snapshot = this.getStatus();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }

  async connect(): Promise<void> {
    if (this.sock && (this.status === 'CONNECTED' || this.status === 'CONNECTING')) {
      return;
    }

    this.manualDisconnect = false;
    this.lastError = null;
    this.status = 'CONNECTING';
    this.emitStatus();

    try {
      await fs.mkdir(this.authDir, { recursive: true });
      const { state, saveCreds } = await useMultiFileAuthState(this.authDir);

      let version: [number, number, number] | undefined;
      try {
        const latest = await fetchLatestBaileysVersion();
        version = latest.version;
      } catch {
        // Fall back to Baileys bundled WA Web version if version check fails
      }

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        logger: pino({ level: this.logLevel }),
        markOnlineOnConnect: false,
      });

      this.sock = sock;
      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
          if (!c.id) continue;
          const phone = c.id.endsWith('@s.whatsapp.net') ? `+${c.id.split('@')[0]}` : null;
          this.knownContacts.set(c.id, {
            jid: c.id,
            kind: 'contact',
            name: c.name || c.notify || phone || c.id,
            phoneE164: phone,
          });
        }
      });

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { margin: 2, width: 280 });
            this.status = 'QR_READY';
            this.emitStatus();
          } catch (err) {
            this.lastError = err instanceof Error ? err.message : 'Failed to render QR code';
            this.status = 'ERROR';
            this.emitStatus();
          }
        }

        if (connection === 'open') {
          this.qrDataUrl = null;
          this.lastError = null;
          this.status = 'CONNECTED';
          const rawId = sock.user?.id ?? '';
          const digits = rawId.split(':')[0]?.split('@')[0];
          this.phoneNumber = digits ? `+${digits}` : null;
          this.displayName = sock.user?.name ?? null;
          this.emitStatus();
        } else if (connection === 'close') {
          this.qrDataUrl = null;
          this.sock = null;
          const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode;
          const loggedOut = statusCode === DisconnectReason.loggedOut;

          if (this.manualDisconnect) {
            this.status = 'DISCONNECTED';
            this.emitStatus();
            return;
          }

          if (loggedOut) {
            this.status = 'DISCONNECTED';
            this.phoneNumber = null;
            this.displayName = null;
            this.lastError = 'Logged out from WhatsApp. Please re-link.';
            await fs.rm(this.authDir, { recursive: true, force: true }).catch(() => undefined);
            this.emitStatus();
          } else {
            this.status = 'CONNECTING';
            this.lastError = 'Connection dropped; reconnecting...';
            this.emitStatus();
            this.scheduleReconnect();
          }
        }
      });
    } catch (err) {
      this.sock = null;
      this.status = 'ERROR';
      this.lastError = err instanceof Error ? err.message : 'Failed to start WhatsApp connection';
      this.emitStatus();
    }
  }

  private scheduleReconnect(): void {
    if (this.reconnectTimer || this.manualDisconnect) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect().catch((err) => {
        this.status = 'ERROR';
        this.lastError = err instanceof Error ? err.message : 'Reconnect failed';
        this.emitStatus();
      });
    }, 3000);
  }

  async disconnect(wipeAuth = false): Promise<void> {
    this.manualDisconnect = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    if (this.sock) {
      try {
        if (wipeAuth) {
          await this.sock.logout().catch(() => undefined);
        }
        this.sock.end(undefined);
      } catch {
        // Ignore socket shutdown errors
      }
      this.sock = null;
    }

    if (wipeAuth) {
      await fs.rm(path.resolve(this.authDir), { recursive: true, force: true }).catch(() => undefined);
      this.phoneNumber = null;
      this.displayName = null;
    }

    this.qrDataUrl = null;
    this.status = 'DISCONNECTED';
    this.emitStatus();
  }

  async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
    if (!this.sock || this.status !== 'CONNECTED') {
      throw new ProviderTransientError('WhatsApp is not connected.');
    }

    let targetJid = input.recipientJid;

    // Verify 1:1 recipient exists on WhatsApp when sending to a phone JID
    if (targetJid.endsWith('@s.whatsapp.net')) {
      const phone = targetJid.split('@')[0];
      try {
        const results = await this.sock.onWhatsApp(phone);
        if (Array.isArray(results)) {
          const match = results[0];
          if (!match?.exists) {
            throw new ProviderPermanentError(`Phone number +${phone} is not registered on WhatsApp.`);
          }
          if (match.jid) {
            targetJid = match.jid;
          }
        }
      } catch (err) {
        if (err instanceof ProviderPermanentError) {
          throw err;
        }
        // Ignore transient USync lookup errors (e.g. bad-request) and attempt direct send
      }
    }

    let payload: AnyMessageContent;

    if (!input.media) {
      if (!input.text) {
        throw new ProviderPermanentError('Cannot send an empty message without media.');
      }
      payload = { text: input.text };
    } else {
      const fileBuffer = await fs.readFile(input.media.filePath).catch(() => null);
      if (!fileBuffer) {
        throw new ProviderPermanentError(`Attachment file missing on disk: ${input.media.fileName}`);
      }

      switch (input.media.kind) {
        case 'image':
          payload = {
            image: fileBuffer,
            caption: input.media.caption || undefined,
            mimetype: input.media.mimeType,
          };
          break;
        case 'video':
          payload = {
            video: fileBuffer,
            caption: input.media.caption || undefined,
            mimetype: input.media.mimeType,
          };
          break;
        case 'audio':
          payload = {
            audio: fileBuffer,
            mimetype: input.media.mimeType,
            ptt: Boolean(input.media.ptt),
          };
          break;
        case 'document':
          payload = {
            document: fileBuffer,
            fileName: input.media.fileName,
            mimetype: input.media.mimeType,
            caption: input.media.caption || undefined,
          };
          break;
      }
    }

    try {
      const sent = await this.sock.sendMessage(targetJid, payload);
      return {
        providerMessageId: sent?.key?.id || `wa-${Date.now()}`,
        sentAtUtc: nowUtcIso(),
      };
    } catch (err) {
      const boomStatus = (err as Boom | undefined)?.output?.statusCode;
      const baseMsg = err instanceof Error ? err.message : 'Unknown WhatsApp send failure';
      const detail = boomStatus ? `${baseMsg} (status ${boomStatus})` : baseMsg;
      throw new ProviderTransientError(detail);
    }
  }

  async listContactsAndGroups(): Promise<ProviderContact[]> {
    const combined = new Map<string, ProviderContact>(this.knownContacts);

    if (this.sock && this.status === 'CONNECTED') {
      try {
        const groups = await this.sock.groupFetchAllParticipating();
        for (const [jid, meta] of Object.entries(groups)) {
          combined.set(jid, {
            jid,
            kind: 'group',
            name: meta.subject || jid,
            phoneE164: null,
          });
        }
      } catch {
        // Ignore transient group sync failures
      }
    }

    return Array.from(combined.values());
  }
}
