import type { FastifyReply } from 'fastify';

export interface SseClient {
  id: string;
  reply: FastifyReply;
}

export class EventBus {
  private clients = new Map<string, FastifyReply>();

  subscribe(id: string, reply: FastifyReply): void {
    this.clients.set(id, reply);
  }

  unsubscribe(id: string): void {
    this.clients.delete(id);
  }

  broadcast(event: string, payload: unknown): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const [id, reply] of this.clients.entries()) {
      try {
        reply.raw.write(serialized);
      } catch {
        this.clients.delete(id);
      }
    }
  }

  closeAll(): void {
    for (const reply of this.clients.values()) {
      try {
        reply.raw.end();
      } catch {
        // Ignore already-closed streams
      }
    }
    this.clients.clear();
  }
}
