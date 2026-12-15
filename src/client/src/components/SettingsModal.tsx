import { useState } from 'react';
import { X } from 'lucide-react';
import type { AppSettings } from '../../../shared/types.js';
import { api } from '../api/client.js';

interface Props {
  settings: AppSettings;
  onClose: () => void;
  onSaved: (updated: AppSettings) => void;
  onError: (msg: string) => void;
}

export function SettingsModal({ settings, onClose, onSaved, onError }: Props) {
  const [form, setForm] = useState<AppSettings>(settings);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      const updated = await api.updateSettings(form);
      onSaved(updated);
      onClose();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h3 className="text-base font-semibold text-white">Scheduler & Safety Settings</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="block">
            <span className="text-slate-300">Startup Grace Window (minutes)</span>
            <input
              type="number"
              min={0}
              max={1440}
              value={form.graceWindowMinutes}
              onChange={(e) => setForm({ ...form, graceWindowMinutes: Number(e.target.value) })}
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-slate-300">Min Delay Jitter (ms)</span>
              <input
                type="number"
                min={0}
                value={form.minJitterMs}
                onChange={(e) => setForm({ ...form, minJitterMs: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </label>
            <label className="block">
              <span className="text-slate-300">Max Delay Jitter (ms)</span>
              <input
                type="number"
                min={0}
                value={form.maxJitterMs}
                onChange={(e) => setForm({ ...form, maxJitterMs: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-slate-300">Hourly Send Cap</span>
              <input
                type="number"
                min={1}
                value={form.hourlySendCap}
                onChange={(e) => setForm({ ...form, hourlySendCap: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </label>
            <label className="block">
              <span className="text-slate-300">Daily Send Cap</span>
              <input
                type="number"
                min={1}
                value={form.dailySendCap}
                onChange={(e) => setForm({ ...form, dailySendCap: Number(e.target.value) })}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
              />
            </label>
          </div>
          <label className="block">
            <span className="text-slate-300">Attachment Retention After Send (days, 0 = keep forever)</span>
            <input
              type="number"
              min={0}
              value={form.attachmentRetentionDays}
              onChange={(e) =>
                setForm({ ...form, attachmentRetentionDays: Number(e.target.value) })
              }
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-white"
            />
          </label>
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            onClick={onClose}
            className="rounded-lg border border-slate-700 px-3.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            disabled={saving}
            onClick={handleSave}
            className="rounded-lg bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}
