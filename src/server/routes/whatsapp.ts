import type { FastifyInstance } from 'fastify';
import type { Repository } from '../db/repository.js';
import type { WhatsAppProvider } from '../providers/types.js';

export function registerWhatsAppRoutes(
  app: FastifyInstance,
  provider: WhatsAppProvider,
  repo: Repository
): void {
  app.get('/api/whatsapp/status', async () => {
    return provider.getStatus();
  });

  app.post('/api/whatsapp/connect', async (_request, reply) => {
    await provider.connect();
    return reply.send(provider.getStatus());
  });

  app.post<{ Querystring: { wipe?: string } }>('/api/whatsapp/disconnect', async (request, reply) => {
    const wipe = request.query.wipe === 'true';
    await provider.disconnect(wipe);
    return reply.send(provider.getStatus());
  });

  app.get<{ Querystring: { q?: string } }>('/api/contacts', async (request) => {
    const q = request.query.q ?? '';
    return { contacts: repo.searchContacts(q) };
  });

  app.post('/api/contacts/sync', async () => {
    const contacts = await provider.listContactsAndGroups();
    if (contacts.length > 0) {
      repo.upsertContacts(contacts);
    }
    return { synced: contacts.length, contacts: repo.searchContacts('') };
  });
}
