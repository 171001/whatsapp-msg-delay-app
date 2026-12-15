import fsPromises from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  CreateMessageSchema,
  UpdateMessageSchema,
  UpdateSettingsSchema,
  type MessageStatus,
} from '../../shared/types.js';
import type { Repository } from '../db/repository.js';
import type { EventBus } from '../events/bus.js';
import type { SchedulerEngine } from '../scheduler/engine.js';
import { normalizePhoneToJid } from '../utils/phone.js';
import { localToUtcIso, nowUtcIso } from '../utils/time.js';

export function registerMessageRoutes(
  app: FastifyInstance,
  repo: Repository,
  scheduler: SchedulerEngine,
  bus: EventBus,
  uploadsDir: string
): void {
  app.get<{ Querystring: { status?: string } }>('/api/messages', async (request) => {
    const status = request.query.status as MessageStatus | 'ALL' | 'UPCOMING' | undefined;
    return { messages: repo.listMessages(status) };
  });

  app.get<{ Params: { id: string } }>('/api/messages/:id', async (request, reply) => {
    const msg = repo.getMessageById(request.params.id);
    if (!msg) return reply.code(404).send({ error: 'Message not found' });
    const logs = repo.getDeliveryLogs(msg.id);
    return { message: msg, logs };
  });

  app.post('/api/messages', async (request, reply) => {
    const parsed = CreateMessageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid request payload',
        issues: parsed.error.issues,
      });
    }

    const input = parsed.data;
    let normalized;
    try {
      normalized = normalizePhoneToJid(input.recipientInput);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Invalid recipient',
      });
    }

    let scheduledAtUtc: string;
    try {
      if (input.scheduledAtUtc) {
        scheduledAtUtc = input.scheduledAtUtc;
      } else if (input.scheduledAtLocal) {
        scheduledAtUtc = localToUtcIso(input.scheduledAtLocal, input.timezone);
      } else {
        scheduledAtUtc = nowUtcIso();
      }
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Invalid scheduled time or timezone',
      });
    }

    if (input.attachmentId) {
      const att = repo.getAttachment(input.attachmentId);
      if (!att) {
        return reply.code(400).send({ error: 'Referenced attachment does not exist' });
      }
    }

    const created = repo.createMessage({
      recipientJid: normalized.jid,
      recipientLabel: input.recipientLabel?.trim() || normalized.defaultLabel,
      messageType: input.messageType,
      bodyText: input.bodyText?.trim() || null,
      status: input.saveAsDraft ? 'DRAFT' : 'SCHEDULED',
      scheduledAtUtc,
      timezone: input.timezone,
      missedPolicy: input.missedPolicy,
      attachmentId: input.attachmentId ?? null,
    });

    bus.broadcast('message:updated', created);
    scheduler.tick();
    return reply.code(201).send(created);
  });

  app.patch<{ Params: { id: string } }>('/api/messages/:id', async (request, reply) => {
    const parsed = UpdateMessageSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid update payload',
      });
    }

    const existing = repo.getMessageById(request.params.id);
    if (!existing) return reply.code(404).send({ error: 'Message not found' });

    const data = parsed.data;
    const patch: Parameters<Repository['updateMessage']>[1] = {};

    if (data.recipientInput !== undefined) {
      try {
        const normalized = normalizePhoneToJid(data.recipientInput);
        patch.recipientJid = normalized.jid;
        patch.recipientLabel = data.recipientLabel?.trim() || normalized.defaultLabel;
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Invalid recipient',
        });
      }
    } else if (data.recipientLabel !== undefined) {
      patch.recipientLabel = data.recipientLabel;
    }

    if (data.messageType !== undefined) patch.messageType = data.messageType;
    if (data.bodyText !== undefined) patch.bodyText = data.bodyText;
    if (data.missedPolicy !== undefined) patch.missedPolicy = data.missedPolicy;
    if (data.attachmentId !== undefined) patch.attachmentId = data.attachmentId;

    const tz = data.timezone ?? existing.timezone;
    if (data.timezone !== undefined) patch.timezone = data.timezone;

    if (data.scheduledAtUtc !== undefined) {
      patch.scheduledAtUtc = data.scheduledAtUtc;
    } else if (data.scheduledAtLocal !== undefined) {
      try {
        patch.scheduledAtUtc = localToUtcIso(data.scheduledAtLocal, tz);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Invalid scheduled date/time',
        });
      }
    }

    if (data.saveAsDraft !== undefined) {
      patch.status = data.saveAsDraft ? 'DRAFT' : 'SCHEDULED';
    }

    try {
      const updated = repo.updateMessage(existing.id, patch);
      bus.broadcast('message:updated', updated);
      scheduler.tick();
      return reply.send(updated);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Failed to update message',
      });
    }
  });

  app.post<{ Params: { id: string } }>('/api/messages/:id/send-now', async (request, reply) => {
    try {
      const updated = repo.forceQueueNow(request.params.id, nowUtcIso());
      scheduler.enqueueImmediate(updated.id);
      return reply.send(updated);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Cannot send immediately',
      });
    }
  });

  app.post<{ Params: { id: string } }>('/api/messages/:id/retry', async (request, reply) => {
    try {
      const updated = repo.retryMessage(request.params.id, nowUtcIso());
      bus.broadcast('message:updated', updated);
      scheduler.tick();
      return reply.send(updated);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Cannot retry message',
      });
    }
  });

  app.post<{ Params: { id: string } }>('/api/messages/:id/cancel', async (request, reply) => {
    try {
      const updated = repo.cancelMessage(request.params.id, nowUtcIso());
      bus.broadcast('message:updated', updated);
      return reply.send(updated);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Cannot cancel message',
      });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/messages/:id', async (request, reply) => {
    try {
      const deletedAttachment = repo.deleteMessage(request.params.id);
      if (deletedAttachment && !deletedAttachment.deletedAtUtc) {
        await fsPromises
          .rm(path.join(uploadsDir, deletedAttachment.storedPath), { force: true })
          .catch(() => undefined);
      }
      bus.broadcast('message:deleted', { id: request.params.id });
      return reply.send({ deleted: true, id: request.params.id });
    } catch (err) {
      return reply.code(404).send({
        error: err instanceof Error ? err.message : 'Message not found',
      });
    }
  });

  app.get('/api/settings', async () => {
    return repo.getSettings();
  });

  app.patch('/api/settings', async (request, reply) => {
    const parsed = UpdateSettingsSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: parsed.error.issues[0]?.message ?? 'Invalid settings payload',
      });
    }
    try {
      return repo.updateSettings(parsed.data);
    } catch (err) {
      return reply.code(400).send({
        error: err instanceof Error ? err.message : 'Failed to update settings',
      });
    }
  });
}
