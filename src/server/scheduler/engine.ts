import fs from 'node:fs/promises';
import path from 'node:path';
import type { Repository } from '../db/repository.js';
import type { EventBus } from '../events/bus.js';
import type { WhatsAppProvider } from '../providers/types.js';
import { nowUtcIso } from '../utils/time.js';
import { SendQueue } from './send-queue.js';

export class SchedulerEngine {
  private pollTimer: NodeJS.Timeout | null = null;
  private cleanupTimer: NodeJS.Timeout | null = null;
  private readonly sendQueue: SendQueue;

  constructor(
    private readonly repo: Repository,
    private readonly provider: WhatsAppProvider,
    private readonly bus: EventBus,
    private readonly uploadsDir: string,
    private readonly pollIntervalMs: number = 5000
  ) {
    this.sendQueue = new SendQueue(repo, provider, bus, uploadsDir);
  }

  start(): void {
    // Run startup crash/reboot recovery before starting poll ticks
    const settings = this.repo.getSettings();
    const recoveredIds = this.repo.recoverOnStartup(nowUtcIso(), settings.graceWindowMinutes);
    for (const id of recoveredIds) {
      const msg = this.repo.getMessageById(id);
      if (msg) this.bus.broadcast('message:updated', msg);
      this.sendQueue.enqueue(id);
    }

    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        this.tick();
      }, this.pollIntervalMs);
    }

    if (!this.cleanupTimer) {
      // Run attachment retention cleanup once an hour
      this.cleanupTimer = setInterval(() => {
        void this.runAttachmentCleanup();
      }, 60 * 60 * 1000);
    }

    // Also run an immediate tick
    this.tick();
  }

  stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.sendQueue.stop();
  }

  tick(): void {
    // Only claim due messages when WhatsApp is connected (or let transient errors handle if disconnected)
    const status = this.provider.getStatus().status;
    if (status !== 'CONNECTED') {
      return;
    }

    const now = nowUtcIso();
    const dueIds = this.repo.findDueMessageIds(now);
    for (const id of dueIds) {
      const claimed = this.repo.claimMessageAtomically(id, now);
      if (claimed) {
        const msg = this.repo.getMessageById(id);
        if (msg) this.bus.broadcast('message:updated', msg);
        this.sendQueue.enqueue(id);
      }
    }
  }

  enqueueImmediate(messageId: string): void {
    const msg = this.repo.getMessageById(messageId);
    if (msg) this.bus.broadcast('message:updated', msg);
    this.sendQueue.enqueue(messageId);
  }

  async runAttachmentCleanup(): Promise<number> {
    const settings = this.repo.getSettings();
    const expired = this.repo.listExpiredAttachments(settings.attachmentRetentionDays);
    let cleaned = 0;

    for (const att of expired) {
      const fullPath = path.join(this.uploadsDir, att.storedPath);
      await fs.rm(fullPath, { force: true }).catch(() => undefined);
      this.repo.markAttachmentDeleted(att.id);
      cleaned += 1;
    }

    return cleaned;
  }
}
