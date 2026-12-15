import { DateTime } from 'luxon';

export function isValidTimezone(timezone: string): boolean {
  const dt = DateTime.now().setZone(timezone);
  return dt.isValid;
}

/**
 * Converts a local ISO datetime string (e.g. "2026-12-15T18:30" or "2026-12-15T18:30:00")
 * interpreted in the given IANA timezone into a UTC ISO-8601 string.
 */
export function localToUtcIso(localIso: string, timezone: string): string {
  if (!isValidTimezone(timezone)) {
    throw new Error(`Invalid IANA timezone: ${timezone}`);
  }

  const dt = DateTime.fromISO(localIso, { zone: timezone });
  if (!dt.isValid) {
    throw new Error(`Invalid local datetime "${localIso}": ${dt.invalidReason ?? 'parse failed'}`);
  }

  const utcIso = dt.toUTC().toISO({ suppressMilliseconds: false });
  if (!utcIso) {
    throw new Error('Failed to serialize UTC timestamp');
  }
  return utcIso;
}

export function nowUtcIso(): string {
  return DateTime.utc().toISO({ suppressMilliseconds: false })!;
}
