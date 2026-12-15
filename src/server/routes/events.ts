import crypto from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { EventBus } from '../events/bus.js';
import type { WhatsAppProvider } from '../providers/types.js';

export function registerEventRoutes(
  app: FastifyInstance,
  bus: EventBus,
  provider: WhatsAppProvider
): void {
  app.get('/api/events', (request, reply) => {
    const clientId = crypto.randomUUID();
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });

    bus.subscribe(clientId, reply);

    // Send initial WhatsApp status snapshot
    const initialStatus = provider.getStatus();
    reply.raw.write(`event: whatsapp:status\ndata: ${JSON.stringify(initialStatus)}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        reply.raw.write(': heartbeat\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 20_000);

    request.raw.on('close', () => {
      clearInterval(keepAlive);
      bus.unsubscribe(clientId);
    });
  });
}
