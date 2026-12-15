import { Ban, CheckCircle2, Clock, Paperclip, Play, RotateCcw, Trash2 } from 'lucide-react';
import type { MessageStatus, ScheduledMessageRecord } from '../../../shared/types.js';
import { api } from '../api/client.js';

export type QueueTab = 'UPCOMING' | 'SENT' | 'FAILED' | 'MISSED' | 'DRAFT' | 'CANCELLED' | 'ALL';

interface Props {
  messages: ScheduledMessageRecord[];
  activeTab: QueueTab;
  onTabChange: (tab: QueueTab) => void;
  onUpdated: (msg: ScheduledMessageRecord) => void;
  onDeleted: (id: string) => void;
  onError: (msg: string) => void;
}

const STATUS_BADGE: Record<MessageStatus, string> = {
  DRAFT: 'bg-slate-800 text-slate-300',
  SCHEDULED: 'bg-sky-500/15 text-sky-300',
  QUEUED: 'bg-indigo-500/15 text-indigo-300',
  SENDING: 'bg-amber-500/15 text-amber-300',
  SENT: 'bg-emerald-500/15 text-emerald-300',
  FAILED: 'bg-rose-500/15 text-rose-300',
  MISSED: 'bg-orange-500/15 text-orange-300',
  CANCELLED: 'bg-slate-800 text-slate-500',
};

function formatLocalTime(utcIso: string, timezone: string): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: timezone,
    }).format(new Date(utcIso));
  } catch {
    return new Date(utcIso).toLocaleString();
  }
}

export function QueueTable({
  messages,
  activeTab,
  onTabChange,
  onUpdated,
  onDeleted,
  onError,
}: Props) {
  const tabs: Array<{ key: QueueTab; label: string }> = [
    { key: 'UPCOMING', label: 'Upcoming' },
    { key: 'SENT', label: 'Sent' },
    { key: 'FAILED', label: 'Failed' },
    { key: 'MISSED', label: 'Missed' },
    { key: 'DRAFT', label: 'Drafts' },
    { key: 'ALL', label: 'All' },
  ];

  const handleAction = async (fn: () => Promise<ScheduledMessageRecord>) => {
    try {
      const updated = await fn();
      onUpdated(updated);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteMessage(id);
      onDeleted(id);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-lg">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 text-sky-400" />
          <h2 className="text-base font-semibold text-white">Delivery Queue</h2>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.key}
              onClick={() => onTabChange(t.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                activeTab === t.key
                  ? 'bg-slate-100 text-slate-950'
                  : 'bg-slate-950 text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {messages.length === 0 ? (
        <div className="rounded-xl border border-slate-800/80 bg-slate-950/40 py-12 text-center text-xs text-slate-500">
          No messages in this view.
        </div>
      ) : (
        <div className="space-y-3">
          {messages.map((m) => (
            <div
              key={m.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/70 p-4 sm:flex-row sm:items-center"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">{m.recipientLabel}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${STATUS_BADGE[m.status]}`}
                  >
                    {m.status}
                  </span>
                  <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                    {m.messageType}
                  </span>
                  {m.attachment && (
                    <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300">
                      <Paperclip className="h-3 w-3" />
                      {m.attachment.originalFilename}
                    </span>
                  )}
                </div>

                {m.bodyText && (
                  <p className="line-clamp-2 text-xs text-slate-300">{m.bodyText}</p>
                )}

                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <span>
                    Target: <strong className="text-slate-300">{formatLocalTime(m.scheduledAtUtc, m.timezone)}</strong> ({m.timezone})
                  </span>
                  {m.sentAtUtc && (
                    <span className="inline-flex items-center gap-1 text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Sent {formatLocalTime(m.sentAtUtc, m.timezone)}
                    </span>
                  )}
                </div>

                {m.lastError && (
                  <p className="text-[11px] text-rose-400">{m.lastError}</p>
                )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                {(m.status === 'DRAFT' ||
                  m.status === 'SCHEDULED' ||
                  m.status === 'MISSED' ||
                  m.status === 'FAILED') && (
                  <button
                    onClick={() => handleAction(() => api.sendNow(m.id))}
                    title="Send Now"
                    className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    <Play className="h-3 w-3" />
                    Send Now
                  </button>
                )}

                {(m.status === 'FAILED' || m.status === 'MISSED') && (
                  <button
                    onClick={() => handleAction(() => api.retryMessage(m.id))}
                    title="Retry"
                    className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Retry
                  </button>
                )}

                {(m.status === 'DRAFT' || m.status === 'SCHEDULED') && (
                  <button
                    onClick={() => handleAction(() => api.cancelMessage(m.id))}
                    title="Cancel"
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-700"
                  >
                    <Ban className="h-3 w-3" />
                    Cancel
                  </button>
                )}

                <button
                  onClick={() => handleDelete(m.id)}
                  title="Delete"
                  className="rounded-lg border border-slate-800 bg-slate-900 p-1.5 text-slate-400 hover:border-rose-500/40 hover:text-rose-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
