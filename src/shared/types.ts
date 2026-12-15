import { z } from 'zod';

export const MESSAGE_TYPES = ['TEXT', 'IMAGE', 'VIDEO', 'DOCUMENT', 'AUDIO'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const MESSAGE_STATUSES = [
  'DRAFT',
  'SCHEDULED',
  'QUEUED',
  'SENDING',
  'SENT',
  'FAILED',
  'MISSED',
  'CANCELLED',
] as const;
export type MessageStatus = (typeof MESSAGE_STATUSES)[number];

export const MISSED_POLICIES = ['GRACE_15M', 'ALWAYS_SEND', 'SKIP'] as const;
export type MissedPolicy = (typeof MISSED_POLICIES)[number];

export const WHATSAPP_STATUSES = [
  'DISCONNECTED',
  'CONNECTING',
  'QR_READY',
  'CONNECTED',
  'ERROR',
] as const;
export type WhatsAppStatus = (typeof WHATSAPP_STATUSES)[number];

export interface AttachmentRecord {
  id: string;
  messageId: string | null;
  mediaKind: 'image' | 'video' | 'document' | 'audio';
  originalFilename: string;
  storedPath: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  isVoiceNote: boolean;
  deletedAtUtc: string | null;
  createdAtUtc: string;
}

export interface ScheduledMessageRecord {
  id: string;
  recipientJid: string;
  recipientLabel: string;
  messageType: MessageType;
  bodyText: string | null;
  status: MessageStatus;
  scheduledAtUtc: string;
  timezone: string;
  missedPolicy: MissedPolicy;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAtUtc: string | null;
  providerMessageId: string | null;
  lastError: string | null;
  sentAtUtc: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
  attachment: AttachmentRecord | null;
}

export interface DeliveryLogRecord {
  id: number;
  messageId: string;
  event: string;
  detail: string | null;
  createdAtUtc: string;
}

export interface ContactRecord {
  jid: string;
  kind: 'contact' | 'group';
  name: string;
  phoneE164: string | null;
  syncedAtUtc: string;
}

export interface AppSettings {
  graceWindowMinutes: number;
  minJitterMs: number;
  maxJitterMs: number;
  hourlySendCap: number;
  dailySendCap: number;
  attachmentRetentionDays: number;
}

export interface WhatsAppStatusPayload {
  provider: 'baileys' | 'mock';
  status: WhatsAppStatus;
  phoneNumber: string | null;
  displayName: string | null;
  qrDataUrl: string | null;
  lastError: string | null;
}

export const CreateMessageSchema = z
  .object({
    recipientInput: z.string().trim().min(3, 'Recipient is required'),
    recipientLabel: z.string().trim().optional(),
    messageType: z.enum(MESSAGE_TYPES).default('TEXT'),
    bodyText: z.string().max(4096).nullable().optional(),
    attachmentId: z.string().uuid().nullable().optional(),
    scheduledAtLocal: z.string().trim().optional(),
    scheduledAtUtc: z.string().datetime().optional(),
    timezone: z.string().trim().min(1).default('UTC'),
    missedPolicy: z.enum(MISSED_POLICIES).default('GRACE_15M'),
    saveAsDraft: z.boolean().optional().default(false),
  })
  .superRefine((data, ctx) => {
    if (data.messageType === 'TEXT' && (!data.bodyText || data.bodyText.trim().length === 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['bodyText'],
        message: 'Message text is required for TEXT messages',
      });
    }
    if (data.messageType !== 'TEXT' && !data.attachmentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['attachmentId'],
        message: `An uploaded attachment is required for ${data.messageType} messages`,
      });
    }
    if (!data.saveAsDraft && !data.scheduledAtLocal && !data.scheduledAtUtc) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['scheduledAtLocal'],
        message: 'Scheduled date/time is required unless saving as draft',
      });
    }
  });

export const UpdateMessageSchema = z.object({
  recipientInput: z.string().trim().min(3).optional(),
  recipientLabel: z.string().trim().optional(),
  messageType: z.enum(MESSAGE_TYPES).optional(),
  bodyText: z.string().max(4096).nullable().optional(),
  attachmentId: z.string().uuid().nullable().optional(),
  scheduledAtLocal: z.string().trim().optional(),
  scheduledAtUtc: z.string().datetime().optional(),
  timezone: z.string().trim().min(1).optional(),
  missedPolicy: z.enum(MISSED_POLICIES).optional(),
  saveAsDraft: z.boolean().optional(),
});

export const UpdateSettingsSchema = z
  .object({
    graceWindowMinutes: z.number().int().min(0).max(1440).optional(),
    minJitterMs: z.number().int().min(0).max(60_000).optional(),
    maxJitterMs: z.number().int().min(0).max(120_000).optional(),
    hourlySendCap: z.number().int().min(1).max(1000).optional(),
    dailySendCap: z.number().int().min(1).max(5000).optional(),
    attachmentRetentionDays: z.number().int().min(0).max(3650).optional(),
  })
  .refine(
    (data) =>
      data.minJitterMs === undefined ||
      data.maxJitterMs === undefined ||
      data.minJitterMs <= data.maxJitterMs,
    { message: 'minJitterMs must be <= maxJitterMs', path: ['minJitterMs'] }
  );
