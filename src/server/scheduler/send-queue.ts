import path from 'node:path';
import { DateTime } from 'luxon';
import type { Repository } from '../db/repository.js';
import type { EventBus } from '../events/bus.js';
import {
  ProviderPermanentError,
  ProviderTransientError,
  type SendMessageInput,
  type WhatsAppProvider,
} from '../providers/types.js';
import { verifyFileChecksum } from '../utils/media.js';
import { nowUtcIso } from '../utils/time.js';

const BACKOFF_SECONDS = [30, 120, 600] as const;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class SendQueue {
  private queue: string[] = [];
  private enqueuedSet = new Set<string>();
  private processing = false;
  private stopped = false;

  constructor(
    private readonly repo: Repository,
    private readonly provider: WhatsAppProvider,
    private readonly bus: EventBus,
    private readonly uploadsDir: string
  ) {}

  enqueue(messageId: string): void {
    if (this.stopped || this.enqueuedSet.has(messageId)) return;
    this.enqueuedSet.add(messageId);
    this.queue.push(messageId);
    void this.drain();
  }

  stop(): void {
    this.stopped = true;
    this.queue = [];
    this.enqueuedSet.clear();
  }

  private async drain(): Promise<void> {
    if (this.processing || this.stopped) return;
    this.processing = true;

    try {
      while (this.queue.length > 0 && !this.stopped) {
        const messageId = this.queue.shift()!;
        this.enqueuedSet.delete(messageId);

        await this.processMessage(messageId);

        if (this.queue.length > 0 && !this.stopped) {
          const settings = this.repo.getSettings();
          const min = Math.max(0, settings.minJitterMs);
          const max = Math.max(min, settings.maxJitterMs);
          const jitter = min + Math.floor(Math.random() * (max - min + 1));
          if (jitter > 0) {
            await sleep(jitter);
          }
        }
      }
    } finally {
      this.processing = false;
    }
  }

  private async processMessage(messageId: string): Promise<void> {
    const msg = this.repo.getMessageById(messageId);
    if (!msg) return;
    if (msg.status !== 'QUEUED') return;

    const settings = this.repo.getSettings();
    const hourAgo = DateTime.utc().minus({ hours: 1 }).toISO()!;
    const dayAgo = DateTime.utc().minus({ days: 1 }).toISO()!;

    if (this.repo.countSentSince(hourAgo) >= settings.hourlySendCap) {
      const retryAt = DateTime.utc().plus({ minutes: 5 }).toISO()!;
      this.repo.scheduleRetry(
        msg.id,
        retryAt,
        `Hourly send cap (${settings.hourlySendCap}) reached; deferred 5m.`,
        nowUtcIso()
      );
      this.emitMessageUpdate(msg.id);
      return;
    }

    if (this.repo.countSentSince(dayAgo) >= settings.dailySendCap) {
      const retryAt = DateTime.utc().plus({ minutes: 30 }).toISO()!;
      this.repo.scheduleRetry(
        msg.id,
        retryAt,
        `Daily send cap (${settings.dailySendCap}) reached; deferred 30m.`,
        nowUtcIso()
      );
      this.emitMessageUpdate(msg.id);
      return;
    }

    this.repo.markSending(msg.id, nowUtcIso());
    this.emitMessageUpdate(msg.id);

    try {
      const sendInput: SendMessageInput = {
        recipientJid: msg.recipientJid,
        text: msg.bodyText ?? undefined,
      };

      if (msg.messageType !== 'TEXT') {
        if (!msg.attachment) {
          throw new ProviderPermanentError('Missing attachment metadata for media message.');
        }
        if (msg.attachment.deletedAtUtc) {
          throw new ProviderPermanentError('Attachment file was already purged.');
        }
        const fullPath = path.join(this.uploadsDir, msg.attachment.storedPath);
        const checksumOk = await verifyFileChecksum(fullPath, msg.attachment.sha256);
        if (!checksumOk) {
          throw new ProviderPermanentError(
            `Attachment missing or checksum mismatch: ${msg.attachment.originalFilename}`
          );
        }

        sendInput.media = {
          kind: msg.attachment.mediaKind,
          filePath: fullPath,
          mimeType: msg.attachment.mimeType,
          fileName: msg.attachment.originalFilename,
          caption: msg.bodyText ?? undefined,
          ptt: msg.attachment.isVoiceNote,
        };
      }

      const result = await this.provider.sendMessage(sendInput);
      this.repo.markSent(msg.id, result.providerMessageId, result.sentAtUtc);
      this.emitMessageUpdate(msg.id);
      this.bus.broadcast('notification', {
        level: 'success',
        title: 'WhatsApp Message Sent',
        body: `Delivered ${msg.messageType.toLowerCase()} to ${msg.recipientLabel}`,
      });
    } catch (err) {
      const updated = this.repo.getMessageById(msg.id);
      const attemptCount = updated?.attemptCount ?? msg.attemptCount + 1;
      const maxAttempts = updated?.maxAttempts ?? msg.maxAttempts;
      const errorMsg = err instanceof Error ? err.message : 'Unknown error during send';

      if (err instanceof ProviderPermanentError || attemptCount >= maxAttempts) {
        this.repo.markFailed(msg.id, errorMsg, nowUtcIso());
        this.emitMessageUpdate(msg.id);
        this.bus.broadcast('notification', {
          level: 'error',
          title: 'Message Failed',
          body: `Failed sending to ${msg.recipientLabel}: ${errorMsg}`,
        });
      } else {
        const delaySec =
          BACKOFF_SECONDS[Math.min(Math.max(0, attemptCount - 1), BACKOFF_SECONDS.length - 1)];
        const nextRetryAt = DateTime.utc().plus({ seconds: delaySec }).toISO()!;
        const reason =
          err instanceof ProviderTransientError ? errorMsg : `Transient failure: ${errorMsg}`;
        this.repo.scheduleRetry(msg.id, nextRetryAt, reason, nowUtcIso());
        this.emitMessageUpdate(msg.id);
      }
    }
  }

  private emitMessageUpdate(messageId: string): void {
    const updated = this.repo.getMessageById(messageId);
    if (updated) {
      this.bus.broadcast('message:updated', updated);
    }
  }
}
