import path from 'node:path';

export interface ServerConfig {
  port: number;
  host: string;
  dataDir: string;
  dbPath: string;
  uploadsDir: string;
  authDir: string;
  providerMode: 'baileys' | 'mock';
  logLevel: string;
}

export function loadConfig(): ServerConfig {
  const port = Number(process.env.PORT ?? 3001);
  const host = process.env.HOST ?? '127.0.0.1';
  const dataDir = path.resolve(process.env.DATA_DIR ?? './data');
  const providerMode = process.env.WHATSAPP_PROVIDER === 'mock' ? 'mock' : 'baileys';
  const logLevel = process.env.LOG_LEVEL ?? 'info';

  return {
    port,
    host,
    dataDir,
    dbPath: path.join(dataDir, 'scheduler.db'),
    uploadsDir: path.join(dataDir, 'uploads'),
    authDir: path.join(dataDir, 'baileys-auth'),
    providerMode,
    logLevel,
  };
}
