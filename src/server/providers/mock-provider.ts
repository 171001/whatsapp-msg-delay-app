import crypto from 'node:crypto';
import type { WhatsAppStatus, WhatsAppStatusPayload } from '../../shared/types.js';
import { nowUtcIso } from '../utils/time.js';
import {
  ProviderPermanentError,
  ProviderTransientError,
  type ProviderContact,
  type SendMessageInput,
  type SendMessageResult,
  type WhatsAppProvider,
} from './types.js';

export interface RecordedSend extends SendMessageInput {
  providerMessageId: string;
  sentAtUtc: string;
}

export class MockWhatsAppProvider implements WhatsAppProvider {
  readonly name = 'mock' as const;

  private status: WhatsAppStatus = 'DISCONNECTED';
  private listeners = new Set<(payload: WhatsAppStatusPayload) => void>();
  public sentMessages: RecordedSend[] = [];
  public transientFailuresRemaining = 0;
  public nextPermanentError: string | null = null;
  public autoConnectOnStart: boolean;

  private mockContacts: ProviderContact[] = [
    {
      jid: '14155552671@s.whatsapp.net',
      kind: 'contact',
      name: 'Alex Rivera (Demo)',
      phoneE164: '+14155552671',
    },
    {
      jid: '919876543210@s.whatsapp.net',
      kind: 'contact',
      name: 'Priya Sharma (Demo)',
      phoneE164: '+919876543210',
    },
    {
      jid: '120363042188888888@g.us',
      kind: 'group',
      name: 'Project Launch Team (Demo Group)',
      phoneE164: null,
    },
  ];

  constructor(options?: { autoConnect?: boolean }) {
    this.autoConnectOnStart = options?.autoConnect ?? true;
    if (this.autoConnectOnStart) {
      this.status = 'CONNECTED';
    }
  }

  getStatus(): WhatsAppStatusPayload {
    return {
      provider: this.name,
      status: this.status,
      phoneNumber: this.status === 'CONNECTED' ? '+15550100999' : null,
      displayName: this.status === 'CONNECTED' ? 'Mock WhatsApp Device' : null,
      qrDataUrl: null,
      lastError: null,
    };
  }

  onStatusChange(listener: (payload: WhatsAppStatusPayload) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitStatus(): void {
    const payload = this.getStatus();
    for (const listener of this.listeners) {
      listener(payload);
    }
  }

  async connect(): Promise<void> {
    this.status = 'CONNECTED';
    this.emitStatus();
  }

  async disconnect(): Promise<void> {
    this.status = 'DISCONNECTED';
    this.emitStatus();
  }

  async sendMessage(input: SendMessageInput): Promise<SendMessageResult> {
    if (this.status !== 'CONNECTED') {
      throw new ProviderTransientError('Mock WhatsApp provider is disconnected');
    }

    if (this.nextPermanentError) {
      const msg = this.nextPermanentError;
      this.nextPermanentError = null;
      throw new ProviderPermanentError(msg);
    }

    if (this.transientFailuresRemaining > 0) {
      this.transientFailuresRemaining -= 1;
      throw new ProviderTransientError('Simulated transient network disconnect');
    }

    const providerMessageId = `mock-${crypto.randomUUID()}`;
    const sentAtUtc = nowUtcIso();
    this.sentMessages.push({ ...input, providerMessageId, sentAtUtc });
    return { providerMessageId, sentAtUtc };
  }

  async listContactsAndGroups(): Promise<ProviderContact[]> {
    return this.mockContacts;
  }
}
