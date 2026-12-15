import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Repository } from '../db/repository.js';
import { inferMediaKind, saveStreamedUpload, validateMimeForKind } from '../utils/media.js';

export function registerAttachmentRoutes(
  app: FastifyInstance,
  repo: Repository,
  uploadsDir: string
): void {
  app.post<{ Querystring: { kind?: string; voiceNote?: string } }>(
    '/api/attachments',
    async (request, reply) => {
      const part = await request.file();
      if (!part) {
        return reply.code(400).send({ error: 'No file provided in multipart upload' });
      }

      const mediaKind = inferMediaKind(part.mimetype, request.query.kind);
      try {
        validateMimeForKind(mediaKind, part.mimetype);
      } catch (err) {
        // Consume stream before returning 400
        part.file.resume();
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Unsupported MIME type',
        });
      }

      try {
        const saved = await saveStreamedUpload({
          stream: part.file,
          uploadsDir,
          originalFilename: part.filename,
          mimeType: part.mimetype,
          mediaKind,
        });

        const record = repo.createAttachment({
          id: saved.id,
          mediaKind,
          originalFilename: saved.originalFilename,
          storedPath: saved.storedFilename,
          mimeType: part.mimetype,
          sizeBytes: saved.sizeBytes,
          sha256: saved.sha256,
          isVoiceNote: mediaKind === 'audio' && request.query.voiceNote === 'true',
        });

        return reply.code(201).send(record);
      } catch (err) {
        return reply.code(400).send({
          error: err instanceof Error ? err.message : 'Failed to store attachment',
        });
      }
    }
  );

  app.get<{ Params: { id: string } }>('/api/attachments/:id', async (request, reply) => {
    const att = repo.getAttachment(request.params.id);
    if (!att || att.deletedAtUtc) {
      return reply.code(404).send({ error: 'Attachment not found' });
    }

    const fullPath = path.join(uploadsDir, att.storedPath);
    try {
      await fsPromises.access(fullPath);
    } catch {
      return reply.code(404).send({ error: 'Attachment file missing on disk' });
    }

    reply.header('Content-Type', att.mimeType);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header(
      'Content-Disposition',
      `inline; filename="${att.originalFilename.replace(/"/g, '')}"`
    );
    return reply.send(fs.createReadStream(fullPath));
  });
}
