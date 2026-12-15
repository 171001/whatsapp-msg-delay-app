import crypto from 'node:crypto';
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export type MediaKind = 'image' | 'video' | 'document' | 'audio';

export const MEDIA_SIZE_LIMITS: Record<MediaKind, number> = {
  image: 16 * 1024 * 1024, // 16 MB
  video: 16 * 1024 * 1024, // 16 MB
  audio: 16 * 1024 * 1024, // 16 MB
  document: 100 * 1024 * 1024, // 100 MB
};

const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);
const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/3gpp', 'video/quicktime']);
const ALLOWED_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/opus',
  'audio/mp4',
  'audio/aac',
  'audio/wav',
  'audio/webm',
]);

export function sanitizeOriginalFilename(filename: string): string {
  const base = path.basename(filename || 'file').replace(/[\r\n\0<>:"/\\|?*]+/g, '_').trim();
  return base.length > 0 ? base.slice(0, 180) : 'attachment';
}

export function inferMediaKind(mimeType: string, requestedKind?: string): MediaKind {
  if (
    requestedKind === 'image' ||
    requestedKind === 'video' ||
    requestedKind === 'document' ||
    requestedKind === 'audio'
  ) {
    return requestedKind;
  }
  const lower = mimeType.toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(lower)) return 'image';
  if (ALLOWED_VIDEO_MIMES.has(lower)) return 'video';
  if (ALLOWED_AUDIO_MIMES.has(lower)) return 'audio';
  return 'document';
}

export function validateMimeForKind(kind: MediaKind, mimeType: string): void {
  const lower = mimeType.toLowerCase().split(';')[0].trim();
  if (kind === 'image' && !ALLOWED_IMAGE_MIMES.has(lower)) {
    throw new Error(`Unsupported image MIME type: ${mimeType}. Allowed: JPG, PNG, WebP, GIF.`);
  }
  if (kind === 'video' && !ALLOWED_VIDEO_MIMES.has(lower)) {
    throw new Error(`Unsupported video MIME type: ${mimeType}. Allowed: MP4, 3GP, MOV.`);
  }
  if (kind === 'audio' && !ALLOWED_AUDIO_MIMES.has(lower)) {
    throw new Error(`Unsupported audio MIME type: ${mimeType}. Allowed: MP3, OGG/Opus, M4A, AAC, WAV.`);
  }
  // Document allows any non-executable or general file MIME
  if (kind === 'document' && lower === 'application/x-msdownload') {
    throw new Error('Executable .exe/.dll uploads are blocked for safety.');
  }
}

export async function saveStreamedUpload(params: {
  stream: NodeJS.ReadableStream;
  uploadsDir: string;
  originalFilename: string;
  mimeType: string;
  mediaKind: MediaKind;
}): Promise<{
  id: string;
  storedFilename: string;
  fullPath: string;
  originalFilename: string;
  sizeBytes: number;
  sha256: string;
}> {
  await fsPromises.mkdir(params.uploadsDir, { recursive: true });

  const id = crypto.randomUUID();
  const safeOriginal = sanitizeOriginalFilename(params.originalFilename);
  const ext = path.extname(safeOriginal).slice(0, 16);
  const storedFilename = `${id}${ext}`;
  const fullPath = path.join(params.uploadsDir, storedFilename);
  const maxBytes = MEDIA_SIZE_LIMITS[params.mediaKind];

  const hash = crypto.createHash('sha256');
  let sizeBytes = 0;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      sizeBytes += chunk.length;
      if (sizeBytes > maxBytes) {
        callback(
          new Error(
            `File exceeds the ${Math.round(maxBytes / (1024 * 1024))} MB limit for ${params.mediaKind} uploads.`
          )
        );
        return;
      }
      hash.update(chunk);
      callback(null, chunk);
    },
  });

  try {
    await pipeline(params.stream, meter, fs.createWriteStream(fullPath));
  } catch (err) {
    await fsPromises.rm(fullPath, { force: true }).catch(() => undefined);
    throw err;
  }

  if (sizeBytes === 0) {
    await fsPromises.rm(fullPath, { force: true }).catch(() => undefined);
    throw new Error('Uploaded file is empty.');
  }

  return {
    id,
    storedFilename,
    fullPath,
    originalFilename: safeOriginal,
    sizeBytes,
    sha256: hash.digest('hex'),
  };
}

export async function verifyFileChecksum(filePath: string, expectedSha256: string): Promise<boolean> {
  try {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    for await (const chunk of stream) {
      hash.update(chunk as Buffer);
    }
    return hash.digest('hex') === expectedSha256;
  } catch {
    return false;
  }
}
