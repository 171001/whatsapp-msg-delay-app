import fs from 'node:fs';
import path from 'node:path';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance } from 'fastify';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from './db/client.js';
import { Repository } from './db/repository.js';
import { EventBus } from './events/bus.js';
import { BaileysProvider } from './providers/baileys-provider.js';
import { MockWhatsAppProvider } from './providers/mock-provider.js';
import type { WhatsAppProvider } from './providers/types.js';
import { registerAttachmentRoutes } from './routes/attachments.js';
import { registerEventRoutes } from './routes/events.js';
import { registerMessageRoutes } from './routes/messages.js';
import { registerWhatsAppRoutes } from './routes/whatsapp.js';
import { SchedulerEngine } from './scheduler/engine.js';

export interface AppContext {
  app: FastifyInstance;
  db: DatabaseSync;
  repo: Repository;
  provider: WhatsAppProvider;
  scheduler: SchedulerEngine;
  bus: EventBus;
  close: () => Promise<void>;
}

export interface BuildAppOptions {
  dbPath: string;
  uploadsDir: string;
  authDir: string;
  provider?: WhatsAppProvider;
  providerMode?: 'baileys' | 'mock';
  pollIntervalMs?: number;
  logLevel?: string;
  serveStaticClient?: boolean;
}

export async function buildApp(options: BuildAppOptions): Promise<AppContext> {
  const db = openDatabase(options.dbPath);
  const repo = new Repository(db);
  const bus = new EventBus();

  const provider: WhatsAppProvider =
    options.provider ??
    (options.providerMode === 'mock'
      ? new MockWhatsAppProvider()
      : new BaileysProvider(options.authDir, options.logLevel ?? 'warn'));

  const unsubscribeProvider = provider.onStatusChange((payload) => {
    repo.upsertSessionState({
      provider: payload.provider,
      status: payload.status,
      phoneNumber: payload.phoneNumber,
      displayName: payload.displayName,
    });
    bus.broadcast('whatsapp:status', payload);
    if (payload.qrDataUrl) {
      bus.broadcast('whatsapp:qr', { qrDataUrl: payload.qrDataUrl });
    }
    if (payload.status === 'CONNECTED') {
      scheduler.tick();
      void provider
        .listContactsAndGroups()
        .then((contacts) => {
          if (contacts.length > 0) repo.upsertContacts(contacts);
        })
        .catch(() => undefined);
    }
  });

  const scheduler = new SchedulerEngine(
    repo,
    provider,
    bus,
    options.uploadsDir,
    options.pollIntervalMs ?? 5000
  );

  const app = Fastify({
    logger: options.logLevel === 'silent' ? false : { level: options.logLevel ?? 'info' },
  });

  await app.register(cors, { origin: true });
  await app.register(multipart, {
    limits: {
      fileSize: 105 * 1024 * 1024, // 105 MB hard cap
      files: 1,
    },
  });

  app.get('/api/health', async () => {
    return {
      ok: true,
      provider: provider.name,
      whatsappStatus: provider.getStatus().status,
    };
  });

  registerWhatsAppRoutes(app, provider, repo);
  registerAttachmentRoutes(app, repo, options.uploadsDir);
  registerMessageRoutes(app, repo, scheduler, bus, options.uploadsDir);
  registerEventRoutes(app, bus, provider);

  if (options.serveStaticClient !== false) {
    const clientDistDir = path.resolve(process.cwd(), 'dist/client');
    if (fs.existsSync(clientDistDir)) {
      await app.register(fastifyStatic, {
        root: clientDistDir,
        prefix: '/',
      });
      app.setNotFoundHandler((request, reply) => {
        if (request.url.startsWith('/api/')) {
          return reply.code(404).send({ error: 'API route not found' });
        }
        return reply.sendFile('index.html');
      });
    }
  }

  return {
    app,
    db,
    repo,
    provider,
    scheduler,
    bus,
    close: async () => {
      scheduler.stop();
      unsubscribeProvider();
      bus.closeAll();
      await provider.disconnect(false).catch(() => undefined);
      await app.close();
      db.close();
    },
  };
}
