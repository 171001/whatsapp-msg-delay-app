import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Settings } from 'lucide-react';
import type {
  AppSettings,
  ContactRecord,
  ScheduledMessageRecord,
  WhatsAppStatusPayload,
} from '../../shared/types.js';
import { api, type ToastNotification, useEventStream } from './api/client.js';
import { ComposerForm } from './components/ComposerForm.js';
import { ConnectionCard } from './components/ConnectionCard.js';
import { QueueTable, type QueueTab } from './components/QueueTable.js';
import { SettingsModal } from './components/SettingsModal.js';

export default function App() {
  const [waStatus, setWaStatus] = useState<WhatsAppStatusPayload>({
    provider: 'baileys',
    status: 'DISCONNECTED',
    phoneNumber: null,
    displayName: null,
    qrDataUrl: null,
    lastError: null,
  });
  const [contacts, setContacts] = useState<ContactRecord[]>([]);
  const [messages, setMessages] = useState<ScheduledMessageRecord[]>([]);
  const [activeTab, setActiveTab] = useState<QueueTab>('UPCOMING');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [toasts, setToasts] = useState<ToastNotification[]>([]);

  const pushToast = useCallback((note: Omit<ToastNotification, 'id'>) => {
    const id = crypto.randomUUID();
    setToasts((prev) => [{ id, ...note }, ...prev].slice(0, 4));
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const pushError = useCallback(
    (msg: string) => pushToast({ level: 'error', title: 'Error', body: msg }),
    [pushToast]
  );

  const loadMessages = useCallback(
    async (tab: QueueTab) => {
      try {
        const res = await api.listMessages(tab);
        setMessages(res.messages);
      } catch (err) {
        pushError(err instanceof Error ? err.message : 'Failed to load messages');
      }
    },
    [pushError]
  );

  const loadContacts = useCallback(async () => {
    try {
      const res = await api.searchContacts('');
      setContacts(res.contacts);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    void api.getWhatsAppStatus().then(setWaStatus).catch(() => undefined);
    void api.getSettings().then(setSettings).catch(() => undefined);
    void loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    void loadMessages(activeTab);
  }, [activeTab, loadMessages]);

  useEffect(() => {
    if (waStatus.status !== 'CONNECTING' && waStatus.status !== 'QR_READY') {
      return;
    }
    const timer = setInterval(() => {
      void api.getWhatsAppStatus().then(setWaStatus).catch(() => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [waStatus.status]);

  useEventStream({
    onWhatsAppStatus: setWaStatus,
    onQrCode: (qrDataUrl) => {
      setWaStatus((prev) => ({
        ...prev,
        status: 'QR_READY',
        qrDataUrl,
        lastError: null,
      }));
    },
    onMessageUpdated: () => {
      void loadMessages(activeTab);
    },
    onMessageDeleted: (id) => {
      setMessages((prev) => prev.filter((m) => m.id !== id));
    },
    onNotification: pushToast,
  });

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500 text-slate-950">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white">
                WhatsApp Scheduled Messenger
              </h1>
              <p className="text-xs text-slate-400">
                Schedule texts, images, videos, files & voice notes
              </p>
            </div>
          </div>

          {settings && (
            <button
              onClick={() => setShowSettings(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-300 hover:border-slate-700 hover:text-white"
            >
              <Settings className="h-4 w-4" />
              Settings
            </button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
        <ConnectionCard
          status={waStatus}
          onStatusChange={setWaStatus}
          onRefreshContacts={loadContacts}
          onError={pushError}
        />

        <ComposerForm
          contacts={contacts}
          onScheduled={() => {
            pushToast({
              level: 'success',
              title: 'Saved',
              body: 'Message added to queue.',
            });
            void loadMessages(activeTab);
          }}
          onError={pushError}
        />

        <QueueTable
          messages={messages}
          activeTab={activeTab}
          onTabChange={setActiveTab}
          onUpdated={() => void loadMessages(activeTab)}
          onDeleted={(id) => setMessages((prev) => prev.filter((m) => m.id !== id))}
          onError={pushError}
        />
      </main>

      {showSettings && settings && (
        <SettingsModal
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSaved={(updated) => {
            setSettings(updated);
            pushToast({ level: 'success', title: 'Settings Saved', body: 'Configuration updated.' });
          }}
          onError={pushError}
        />
      )}

      {/* Toasts */}
      <div className="fixed bottom-4 right-4 z-50 flex w-80 flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`rounded-xl border px-4 py-3 text-xs shadow-xl ${
              t.level === 'error'
                ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
                : t.level === 'success'
                  ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                  : 'border-slate-700 bg-slate-900/95 text-slate-200'
            }`}
          >
            <p className="font-semibold">{t.title}</p>
            <p className="mt-0.5 opacity-90">{t.body}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
