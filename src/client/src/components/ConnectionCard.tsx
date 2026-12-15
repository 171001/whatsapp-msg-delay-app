import { useState } from 'react';
import { Link2, Link2Off, Loader2, QrCode, RefreshCw, Smartphone } from 'lucide-react';
import type { WhatsAppStatusPayload } from '../../../shared/types.js';
import { api } from '../api/client.js';

interface Props {
  status: WhatsAppStatusPayload;
  onStatusChange: (status: WhatsAppStatusPayload) => void;
  onRefreshContacts: () => void;
  onError: (msg: string) => void;
}

export function ConnectionCard({ status, onStatusChange, onRefreshContacts, onError }: Props) {
  const [busy, setBusy] = useState(false);

  const handleConnect = async () => {
    setBusy(true);
    try {
      const next = await api.connectWhatsApp();
      onStatusChange(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to initiate WhatsApp connection');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnect = async (wipe: boolean) => {
    setBusy(true);
    try {
      const next = await api.disconnectWhatsApp(wipe);
      onStatusChange(next);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to disconnect WhatsApp');
    } finally {
      setBusy(false);
    }
  };

  const handleSync = async () => {
    setBusy(true);
    try {
      await api.syncContacts();
      onRefreshContacts();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to sync contacts');
    } finally {
      setBusy(false);
    }
  };

  const badgeColors: Record<WhatsAppStatusPayload['status'], string> = {
    CONNECTED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    CONNECTING: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    QR_READY: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    DISCONNECTED: 'bg-slate-800 text-slate-300 border-slate-700',
    ERROR: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  };

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Smartphone className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-base font-semibold text-white">WhatsApp Connection</h2>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${badgeColors[status.status]}`}
              >
                {status.status === 'CONNECTING' && <Loader2 className="h-3 w-3 animate-spin" />}
                {status.status}
              </span>
              <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] uppercase tracking-wider text-slate-400">
                {status.provider}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              {status.status === 'CONNECTED'
                ? `Linked as ${status.displayName || 'WhatsApp User'} (${status.phoneNumber || 'Active'})`
                : status.lastError || 'Link your WhatsApp account to dispatch scheduled messages.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {status.status === 'CONNECTED' ? (
            <>
              <button
                onClick={handleSync}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync Contacts
              </button>
              <button
                onClick={() => handleDisconnect(false)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                <Link2Off className="h-3.5 w-3.5" />
                Disconnect
              </button>
              <button
                onClick={() => handleDisconnect(true)}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
              >
                Unlink Device
              </button>
            </>
          ) : (
            <button
              onClick={handleConnect}
              disabled={busy || status.status === 'CONNECTING'}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              {status.status === 'CONNECTING' ? 'Connecting...' : 'Link WhatsApp'}
            </button>
          )}
        </div>
      </div>

      {status.status === 'QR_READY' && status.qrDataUrl && (
        <div className="mt-5 flex flex-col items-center gap-3 rounded-xl border border-sky-500/30 bg-slate-950/80 p-5 text-center sm:flex-row sm:text-left">
          <img
            src={status.qrDataUrl}
            alt="WhatsApp Linked Device QR Code"
            className="h-44 w-44 rounded-lg bg-white p-2"
          />
          <div className="space-y-1.5">
            <div className="flex items-center justify-center gap-2 text-sm font-semibold text-sky-300 sm:justify-start">
              <QrCode className="h-4 w-4" />
              Scan QR Code in WhatsApp
            </div>
            <p className="text-xs leading-relaxed text-slate-300">
              Open WhatsApp on your phone, tap <strong>Settings / Menu → Linked Devices → Link a Device</strong>, and point your camera at this QR code.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
