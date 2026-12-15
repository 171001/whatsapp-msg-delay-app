import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DateTime } from 'luxon';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp, type AppContext } from '../../src/server/app.js';
import { MockWhatsAppProvider } from '../../src/server/providers/mock-provider.js';

async function waitFor(fn: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 30));
  }
  throw new Error('Timed out waiting for condition');
}

describe('Scheduler & API Integration', () => {
  let tmpDir: string;
  let mockProvider: MockWhatsAppProvider;
  let ctx: AppContext;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'wa-sched-test-'));
    mockProvider = new MockWhatsAppProvider({ autoConnect: true });
    ctx = await buildApp({
      dbPath: path.join(tmpDir, 'test.db'),
      uploadsDir: path.join(tmpDir, 'uploads'),
      authDir: path.join(tmpDir, 'auth'),
      provider: mockProvider,
      pollIntervalMs: 50,
      logLevel: 'silent',
      serveStaticClient: false,
    });
    // Eliminate random jitter in tests for deterministic speed
    ctx.repo.updateSettings({ minJitterMs: 0, maxJitterMs: 0 });
  });

  afterEach(async () => {
    await ctx.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('dispatches a due scheduled message exactly once and marks it SENT', async () => {
    ctx.scheduler.start();

    const targetUtc = DateTime.utc().plus({ milliseconds: 150 }).toISO()!;
    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: {
        recipientInput: '+14155552671',
        messageType: 'TEXT',
        bodyText: 'Hello from scheduled test!',
        scheduledAtUtc: targetUtc,
        timezone: 'UTC',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();

    await waitFor(() => ctx.repo.getMessageById(created.id)?.status === 'SENT');

    expect(mockProvider.sentMessages).toHaveLength(1);
    expect(mockProvider.sentMessages[0]?.recipientJid).toBe('14155552671@s.whatsapp.net');
    expect(mockProvider.sentMessages[0]?.text).toBe('Hello from scheduled test!');

    const logs = ctx.repo.getDeliveryLogs(created.id);
    expect(logs.map((l) => l.event)).toContain('SENT');
  });

  it('recovers overdue messages within grace window and marks expired ones MISSED on startup', async () => {
    const withinGraceUtc = DateTime.utc().minus({ minutes: 5 }).toISO()!;
    const outsideGraceUtc = DateTime.utc().minus({ minutes: 45 }).toISO()!;

    const recoverable = ctx.repo.createMessage({
      recipientJid: '14155552671@s.whatsapp.net',
      recipientLabel: '+14155552671',
      messageType: 'TEXT',
      bodyText: 'Within grace',
      status: 'SCHEDULED',
      scheduledAtUtc: withinGraceUtc,
      timezone: 'UTC',
      missedPolicy: 'GRACE_15M',
    });

    const expired = ctx.repo.createMessage({
      recipientJid: '14155552671@s.whatsapp.net',
      recipientLabel: '+14155552671',
      messageType: 'TEXT',
      bodyText: 'Too late',
      status: 'SCHEDULED',
      scheduledAtUtc: outsideGraceUtc,
      timezone: 'UTC',
      missedPolicy: 'GRACE_15M',
    });

    ctx.scheduler.start();

    await waitFor(() => ctx.repo.getMessageById(recoverable.id)?.status === 'SENT');
    expect(ctx.repo.getMessageById(expired.id)?.status).toBe('MISSED');
    expect(mockProvider.sentMessages.map((m) => m.text)).toEqual(['Within grace']);
  });

  it('handles permanent errors immediately as FAILED and transient errors with retry scheduling', async () => {
    ctx.scheduler.start();

    mockProvider.nextPermanentError = 'Phone number not on WhatsApp';
    const permRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: {
        recipientInput: '+14155552671',
        messageType: 'TEXT',
        bodyText: 'Permanent fail test',
        scheduledAtUtc: DateTime.utc().minus({ seconds: 1 }).toISO()!,
        timezone: 'UTC',
      },
    });
    const permMsg = permRes.json();
    await waitFor(() => ctx.repo.getMessageById(permMsg.id)?.status === 'FAILED');
    expect(ctx.repo.getMessageById(permMsg.id)?.lastError).toContain('not on WhatsApp');

    mockProvider.transientFailuresRemaining = 1;
    const retryRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: {
        recipientInput: '+14155552671',
        messageType: 'TEXT',
        bodyText: 'Transient retry test',
        scheduledAtUtc: DateTime.utc().minus({ seconds: 1 }).toISO()!,
        timezone: 'UTC',
      },
    });
    const retryMsg = retryRes.json();
    await waitFor(() => Boolean(ctx.repo.getMessageById(retryMsg.id)?.nextRetryAtUtc));
    expect(ctx.repo.getMessageById(retryMsg.id)?.status).toBe('SCHEDULED');
  });

  it('uploads an image attachment, links it to a scheduled message, and sends media', async () => {
    ctx.scheduler.start();

    const boundary = '----TestBoundary12345';
    const fakePngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const multipartBody = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\n` +
          `Content-Disposition: form-data; name="file"; filename="photo.png"\r\n` +
          `Content-Type: image/png\r\n\r\n`
      ),
      fakePngHeader,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);

    const uploadRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/attachments?kind=image',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: multipartBody,
    });
    expect(uploadRes.statusCode).toBe(201);
    const att = uploadRes.json();

    const createRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/messages',
      payload: {
        recipientInput: '+14155552671',
        messageType: 'IMAGE',
        bodyText: 'Check this photo',
        attachmentId: att.id,
        scheduledAtUtc: DateTime.utc().minus({ seconds: 1 }).toISO()!,
        timezone: 'UTC',
      },
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();

    await waitFor(() => ctx.repo.getMessageById(created.id)?.status === 'SENT');
    expect(mockProvider.sentMessages).toHaveLength(1);
    expect(mockProvider.sentMessages[0]?.media?.kind).toBe('image');
    expect(mockProvider.sentMessages[0]?.media?.caption).toBe('Check this photo');
  });

  it('allows bodyless POST requests for WhatsApp connect and disconnect', async () => {
    const disconnectRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/whatsapp/disconnect?wipe=false',
    });
    expect(disconnectRes.statusCode).toBe(200);
    expect(disconnectRes.json().status).toBe('DISCONNECTED');

    const connectRes = await ctx.app.inject({
      method: 'POST',
      url: '/api/whatsapp/connect',
    });
    expect(connectRes.statusCode).toBe(200);
    expect(connectRes.json().status).toBe('CONNECTED');
  });
});
