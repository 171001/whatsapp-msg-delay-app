import { useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  FileText,
  Image as ImageIcon,
  Mic,
  Paperclip,
  Send,
  Upload,
  Video,
  X,
} from 'lucide-react';
import type {
  AttachmentRecord,
  ContactRecord,
  MessageType,
  MissedPolicy,
  ScheduledMessageRecord,
} from '../../../shared/types.js';
import { api } from '../api/client.js';

interface Props {
  contacts: ContactRecord[];
  onScheduled: (msg: ScheduledMessageRecord) => void;
  onError: (msg: string) => void;
}

function toLocalDateTimeInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
}

const ACCEPT_BY_TYPE: Record<Exclude<MessageType, 'TEXT'>, string> = {
  IMAGE: 'image/jpeg,image/png,image/webp,image/gif',
  VIDEO: 'video/mp4,video/3gpp,video/quicktime',
  DOCUMENT: '*/*',
  AUDIO: 'audio/*',
};

export function ComposerForm({ contacts, onScheduled, onError }: Props) {
  const detectedTimezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    []
  );

  const [recipientInput, setRecipientInput] = useState('');
  const [recipientLabel, setRecipientLabel] = useState('');
  const [showDropdown, setShowDropdown] = useState(false);

  const [messageType, setMessageType] = useState<MessageType>('TEXT');
  const [bodyText, setBodyText] = useState('');
  const [attachment, setAttachment] = useState<AttachmentRecord | null>(null);
  const [isVoiceNote, setIsVoiceNote] = useState(false);
  const [uploading, setUploading] = useState(false);

  const [scheduledAtLocal, setScheduledAtLocal] = useState(() =>
    toLocalDateTimeInputValue(new Date(Date.now() + 15 * 60 * 1000))
  );
  const [timezone, setTimezone] = useState(detectedTimezone);
  const [missedPolicy, setMissedPolicy] = useState<MissedPolicy>('GRACE_15M');
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filteredContacts = useMemo(() => {
    const q = recipientInput.trim().toLowerCase();
    if (!q) return contacts.slice(0, 12);
    return contacts
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          (c.phoneE164 && c.phoneE164.toLowerCase().includes(q)) ||
          c.jid.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [contacts, recipientInput]);

  const applyPresetMinutes = (minutes: number) => {
    setScheduledAtLocal(toLocalDateTimeInputValue(new Date(Date.now() + minutes * 60 * 1000)));
  };

  const applyTomorrowMorning = () => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    setScheduledAtLocal(toLocalDateTimeInputValue(d));
  };

  const handleFileSelected = async (file: File) => {
    if (messageType === 'TEXT') return;
    setUploading(true);
    try {
      const kind = messageType.toLowerCase() as 'image' | 'video' | 'document' | 'audio';
      const uploaded = await api.uploadAttachment(file, kind, isVoiceNote);
      setAttachment(uploaded);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'File upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async (saveAsDraft: boolean) => {
    setSubmitting(true);
    try {
      const created = await api.createMessage({
        recipientInput,
        recipientLabel: recipientLabel || undefined,
        messageType,
        bodyText: bodyText.trim() || null,
        attachmentId: messageType === 'TEXT' ? null : attachment?.id ?? null,
        scheduledAtLocal: saveAsDraft ? undefined : scheduledAtLocal,
        timezone,
        missedPolicy,
        saveAsDraft,
      });
      onScheduled(created);
      setBodyText('');
      setAttachment(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to schedule message');
    } finally {
      setSubmitting(false);
    }
  };

  const typeButtons: Array<{ type: MessageType; label: string; icon: typeof FileText }> = [
    { type: 'TEXT', label: 'Text', icon: FileText },
    { type: 'IMAGE', label: 'Image', icon: ImageIcon },
    { type: 'VIDEO', label: 'Video', icon: Video },
    { type: 'DOCUMENT', label: 'File', icon: Paperclip },
    { type: 'AUDIO', label: 'Audio', icon: Mic },
  ];

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-lg">
      <div className="mb-5 flex items-center gap-2.5">
        <CalendarClock className="h-5 w-5 text-emerald-400" />
        <h2 className="text-base font-semibold text-white">Compose Scheduled Message</h2>
      </div>

      <div className="space-y-4">
        {/* Recipient */}
        <div className="relative">
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            Recipient (Phone Number with Country Code, Contact, or Group)
          </label>
          <input
            type="text"
            value={recipientInput}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 180)}
            onChange={(e) => {
              setRecipientInput(e.target.value);
              setRecipientLabel('');
            }}
            placeholder="e.g. +14155552671 or search synced contacts..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          {recipientLabel && (
            <p className="mt-1 text-xs text-emerald-400">Selected: {recipientLabel}</p>
          )}
          {showDropdown && filteredContacts.length > 0 && (
            <div className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
              {filteredContacts.map((c) => (
                <button
                  key={c.jid}
                  type="button"
                  onMouseDown={() => {
                    setRecipientInput(c.phoneE164 || c.jid);
                    setRecipientLabel(c.name);
                    setShowDropdown(false);
                  }}
                  className="flex w-full items-center justify-between px-3.5 py-2 text-left text-xs hover:bg-slate-800"
                >
                  <span className="font-medium text-white">{c.name}</span>
                  <span className="text-slate-400">
                    {c.kind === 'group' ? 'Group' : c.phoneE164 || c.jid}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Payload Type Selector */}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">Payload Type</label>
          <div className="grid grid-cols-5 gap-2">
            {typeButtons.map(({ type, label, icon: Icon }) => {
              const active = messageType === type;
              return (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    setMessageType(type);
                    setAttachment(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-medium transition ${
                    active
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Attachment Upload */}
        {messageType !== 'TEXT' && (
          <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/60 p-4">
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPT_BY_TYPE[messageType]}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleFileSelected(f);
              }}
              className="hidden"
            />
            {!attachment ? (
              <div className="flex flex-col items-center gap-2 text-center">
                <Upload className="h-6 w-6 text-slate-400" />
                <p className="text-xs text-slate-300">
                  {uploading
                    ? 'Uploading and computing SHA-256 checksum...'
                    : `Select ${messageType.toLowerCase()} to attach`}
                </p>
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-700 disabled:opacity-50"
                >
                  Choose File
                </button>
                {messageType === 'AUDIO' && (
                  <label className="mt-1 flex items-center gap-2 text-xs text-slate-400">
                    <input
                      type="checkbox"
                      checked={isVoiceNote}
                      onChange={(e) => setIsVoiceNote(e.target.checked)}
                      className="rounded border-slate-700 bg-slate-900 text-emerald-500"
                    />
                    Send as WhatsApp Voice Note (PTT)
                  </label>
                )}
              </div>
            ) : (
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 overflow-hidden">
                  {attachment.mediaKind === 'image' && (
                    <img
                      src={`/api/attachments/${attachment.id}`}
                      alt={attachment.originalFilename}
                      className="h-12 w-12 rounded-lg object-cover"
                    />
                  )}
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-white">
                      {attachment.originalFilename}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {(attachment.sizeBytes / 1024).toFixed(1)} KB • {attachment.mimeType}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setAttachment(null);
                    if (fileInputRef.current) fileInputRef.current.value = '';
                  }}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Message / Caption */}
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-300">
            {messageType === 'TEXT' ? 'Message Text' : 'Caption (Optional)'}
          </label>
          <textarea
            rows={3}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder={
              messageType === 'TEXT'
                ? 'Type your WhatsApp message (*bold*, _italic_, ~strike~)...'
                : 'Optional caption for your media...'
            }
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Schedule Date/Time & Timezone */}
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Send Date & Time
            </label>
            <input
              type="datetime-local"
              value={scheduledAtLocal}
              onChange={(e) => setScheduledAtLocal(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Timezone (IANA) & Offline Policy
            </label>
            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              />
              <select
                value={missedPolicy}
                onChange={(e) => setMissedPolicy(e.target.value as MissedPolicy)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-white focus:border-emerald-500 focus:outline-none"
              >
                <option value="GRACE_15M">Grace Window</option>
                <option value="ALWAYS_SEND">Always Send</option>
                <option value="SKIP">Skip if Missed</option>
              </select>
            </div>
          </div>
        </div>

        {/* Quick Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-slate-400">Quick presets:</span>
          {[
            { label: '+1 min', fn: () => applyPresetMinutes(1) },
            { label: '+5 min', fn: () => applyPresetMinutes(5) },
            { label: '+15 min', fn: () => applyPresetMinutes(15) },
            { label: '+1 hour', fn: () => applyPresetMinutes(60) },
            { label: 'Tomorrow 9:00 AM', fn: applyTomorrowMorning },
          ].map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={p.fn}
              className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:border-slate-700 hover:text-white"
            >
              {p.label}
            </button>
          ))}
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button
            type="button"
            disabled={submitting || uploading}
            onClick={() => handleSubmit(true)}
            className="rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            Save Draft
          </button>
          <button
            type="button"
            disabled={submitting || uploading}
            onClick={() => handleSubmit(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? 'Scheduling...' : 'Schedule Message'}
          </button>
        </div>
      </div>
    </div>
  );
}
