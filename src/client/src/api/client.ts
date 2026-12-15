import { useEffect, useRef } from 'react';
import type {
  AppSettings,
  AttachmentRecord,
  ContactRecord,
  MessageStatus,
  MessageType,
  MissedPolicy,
  ScheduledMessageRecord,
  WhatsAppStatusPayload,
} from '../../../shared/types.js';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const hasJsonBody = init?.body !== undefined && !(init.body instanceof FormData);
  const res = await fetch(url, {
    ...init,
    headers: hasJsonBody
      ? { 'Content-Type': 'application/json', ...(init?.headers ?? {}) }
      : init?.headers,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  getWhatsAppStatus: () => requestJson<WhatsAppStatusPayload>('/api/whatsapp/status'),
  connectWhatsApp: () =>
    requestJson<WhatsAppStatusPayload>('/api/whatsapp/connect', { method: 'POST' }),
  disconnectWhatsApp: (wipe = false) =>
    requestJson<WhatsAppStatusPayload>(`/api/whatsapp/disconnect?wipe=${wipe}`, {
      method: 'POST',
    }),
  searchContacts: (q = '') =>
    requestJson<{ contacts: ContactRecord[] }>(`/api/contacts?q=${encodeURIComponent(q)}`),
  syncContacts: () =>
    requestJson<{ synced: number; contacts: ContactRecord[] }>('/api/contacts/sync', {
      method: 'POST',
    }),
  uploadAttachment: async (
    file: File,
    kind: 'image' | 'video' | 'document' | 'audio',
    voiceNote = false
  ): Promise<AttachmentRecord> => {
    const form = new FormData();
    form.append('file', file);
    return requestJson<AttachmentRecord>(
      `/api/attachments?kind=${kind}&voiceNote=${voiceNote}`,
      { method: 'POST', body: form }
    );
  },
  listMessages: (status: MessageStatus | 'ALL' | 'UPCOMING' = 'ALL') =>
    requestJson<{ messages: ScheduledMessageRecord[] }>(
      `/api/messages?status=${encodeURIComponent(status)}`
    ),
  createMessage: (payload: {
    recipientInput: string;
    recipientLabel?: string;
    messageType: MessageType;
    bodyText?: string | null;
    attachmentId?: string | null;
    scheduledAtLocal?: string;
    timezone: string;
    missedPolicy: MissedPolicy;
    saveAsDraft?: boolean;
  }) =>
    requestJson<ScheduledMessageRecord>('/api/messages', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  sendNow: (id: string) =>
    requestJson<ScheduledMessageRecord>(`/api/messages/${id}/send-now`, { method: 'POST' }),
  retryMessage: (id: string) =>
    requestJson<ScheduledMessageRecord>(`/api/messages/${id}/retry`, { method: 'POST' }),
  cancelMessage: (id: string) =>
    requestJson<ScheduledMessageRecord>(`/api/messages/${id}/cancel`, { method: 'POST' }),
  deleteMessage: (id: string) =>
    requestJson<{ deleted: boolean; id: string }>(`/api/messages/${id}`, { method: 'DELETE' }),
  getSettings: () => requestJson<AppSettings>('/api/settings'),
  updateSettings: (patch: Partial<AppSettings>) =>
    requestJson<AppSettings>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};

export interface ToastNotification {
  id: string;
  level: 'info' | 'success' | 'warning' | 'error';
  title: string;
  body: string;
}

export function useEventStream(handlers: {
  onWhatsAppStatus: (status: WhatsAppStatusPayload) => void;
  onQrCode: (qrDataUrl: string) => void;
  onMessageUpdated: (msg: ScheduledMessageRecord) => void;
  onMessageDeleted: (id: string) => void;
  onNotification: (note: Omit<ToastNotification, 'id'>) => void;
}): void {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    const source = new EventSource('/api/events');

    source.addEventListener('whatsapp:status', (evt) => {
      handlersRef.current.onWhatsAppStatus(JSON.parse((evt as MessageEvent).data));
    });
    source.addEventListener('whatsapp:qr', (evt) => {
      const { qrDataUrl } = JSON.parse((evt as MessageEvent).data) as { qrDataUrl: string };
      handlersRef.current.onQrCode(qrDataUrl);
    });
    source.addEventListener('message:updated', (evt) => {
      handlersRef.current.onMessageUpdated(JSON.parse((evt as MessageEvent).data));
    });
    source.addEventListener('message:deleted', (evt) => {
      const { id } = JSON.parse((evt as MessageEvent).data) as { id: string };
      handlersRef.current.onMessageDeleted(id);
    });
    source.addEventListener('notification', (evt) => {
      handlersRef.current.onNotification(JSON.parse((evt as MessageEvent).data));
    });

    return () => {
      source.close();
    };
  }, []);
}
