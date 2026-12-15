import fs from 'node:fs/promises';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig();
  await fs.mkdir(config.dataDir, { recursive: true });
  await fs.mkdir(config.uploadsDir, { recursive: true });

  const ctx = await buildApp({
    dbPath: config.dbPath,
    uploadsDir: config.uploadsDir,
    authDir: config.authDir,
    providerMode: config.providerMode,
    logLevel: config.logLevel,
  });

  ctx.scheduler.start();

  // If existing Baileys credentials exist or mock mode is enabled, auto-connect on boot
  if (config.providerMode === 'mock') {
    await ctx.provider.connect();
  } else {
    const hasExistingAuth = await fs
      .access(`${config.authDir}/creds.json`)
      .then(() => true)
      .catch(() => false);
    if (hasExistingAuth) {
      await ctx.provider.connect().catch(() => undefined);
    }
  }

  await ctx.app.listen({ port: config.port, host: config.host });
  console.log(
    `WhatsApp Scheduled Messenger listening on http://${config.host}:${config.port} (provider=${config.providerMode})`
  );

  const shutdown = async () => {
    console.log('Shutting down gracefully...');
    await ctx.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
