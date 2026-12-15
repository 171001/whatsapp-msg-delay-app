import type { WhatsAppStatus, WhatsAppStatusPayload } from '../../shared/types.js';

export interface OutboundMedia {
  kind: 'image' | 'video' | 'document' | 'audio';
  filePath: string;
  mimeType: string;
  fileName: string;
  caption?: string;
  ptt?: boolean;
}

export interface SendMessageInput {
  recipientJid: string;
  text?: string;
  media?: OutboundMedia;
}

export interface SendMessageResult {
  providerMessageId: string;
  sentAtUtc: string;
}

export class ProviderTransientError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderTransientError';
  }
}

export class ProviderPermanentError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProviderPermanentError';
  }
}

export interface ProviderContact {
  jid: string;
  kind: 'contact' | 'group';
  name: string;
  phoneE164: string | null;
}

export interface WhatsAppProvider {
  readonly name: 'baileys' | 'mock';
  connect(): Promise<void>;
  disconnect(wipeAuth?: boolean): Promise<void>;
  getStatus(): WhatsAppStatusPayload;
  sendMessage(input: SendMessageInput): Promise<SendMessageResult>;
  listContactsAndGroups(): Promise<ProviderContact[]>;
  onStatusChange(listener: (payload: WhatsAppStatusPayload) => void): () => void;
}

export type { WhatsAppStatus, WhatsAppStatusPayload };
