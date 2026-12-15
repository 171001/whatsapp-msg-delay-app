import { describe, expect, it } from 'vitest';
import { normalizePhoneToJid } from '../../src/server/utils/phone.js';
import { isValidTimezone, localToUtcIso } from '../../src/server/utils/time.js';

describe('normalizePhoneToJid', () => {
  it('normalizes formatted international phone numbers', () => {
    expect(normalizePhoneToJid('+1 (415) 555-2671')).toEqual({
      jid: '14155552671@s.whatsapp.net',
      defaultLabel: '+14155552671',
      isGroup: false,
    });
  });

  it('passes through valid group JIDs and LID JIDs', () => {
    expect(normalizePhoneToJid('120363042188888888@g.us')).toEqual({
      jid: '120363042188888888@g.us',
      defaultLabel: '120363042188888888@g.us',
      isGroup: true,
    });
    expect(normalizePhoneToJid('123456789012345@lid')).toEqual({
      jid: '123456789012345@lid',
      defaultLabel: '123456789012345@lid',
      isGroup: false,
    });
  });

  it('rejects too-short or invalid inputs', () => {
    expect(() => normalizePhoneToJid('123')).toThrow();
    expect(() => normalizePhoneToJid('not-a-number')).toThrow();
  });
});

describe('time utilities', () => {
  it('validates IANA timezones', () => {
    expect(isValidTimezone('Asia/Kolkata')).toBe(true);
    expect(isValidTimezone('America/New_York')).toBe(true);
    expect(isValidTimezone('Invalid/Zone')).toBe(false);
  });

  it('converts local Asia/Kolkata time to UTC ISO', () => {
    const utc = localToUtcIso('2026-12-15T18:30', 'Asia/Kolkata');
    expect(utc).toBe('2026-12-15T13:00:00.000Z');
  });

  it('handles Daylight Saving Time accurately in America/New_York', () => {
    // Summer EDT (UTC-4)
    expect(localToUtcIso('2026-07-01T12:00', 'America/New_York')).toBe('2026-07-01T16:00:00.000Z');
    // Winter EST (UTC-5)
    expect(localToUtcIso('2026-12-01T12:00', 'America/New_York')).toBe('2026-12-01T17:00:00.000Z');
  });
});
