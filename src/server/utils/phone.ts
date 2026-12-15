export interface NormalizedRecipient {
  jid: string;
  defaultLabel: string;
  isGroup: boolean;
}

/**
 * Normalizes a phone number (e.g., "+91 98765 43210") or WhatsApp JID
 * into a canonical WhatsApp JID.
 */
export function normalizePhoneToJid(input: string): NormalizedRecipient {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Recipient cannot be empty');
  }

  if (trimmed.endsWith('@g.us')) {
    const groupPart = trimmed.slice(0, -'@g.us'.length);
    if (!/^[0-9-]+$/.test(groupPart)) {
      throw new Error(`Invalid WhatsApp group JID: ${trimmed}`);
    }
    return {
      jid: trimmed,
      defaultLabel: trimmed,
      isGroup: true,
    };
  }

  if (trimmed.endsWith('@s.whatsapp.net')) {
    const digits = trimmed.slice(0, -'@s.whatsapp.net'.length);
    if (!/^\d{7,15}$/.test(digits)) {
      throw new Error(`Invalid WhatsApp user JID: ${trimmed}`);
    }
    return {
      jid: trimmed,
      defaultLabel: `+${digits}`,
      isGroup: false,
    };
  }

  if (trimmed.endsWith('@lid')) {
    const lidPart = trimmed.slice(0, -'@lid'.length);
    if (!/^\d+(?::\d+)?$/.test(lidPart)) {
      throw new Error(`Invalid WhatsApp LID JID: ${trimmed}`);
    }
    return {
      jid: trimmed,
      defaultLabel: trimmed,
      isGroup: false,
    };
  }

  // Strip +, spaces, dashes, parentheses
  const digits = trimmed.replace(/[\s\-()+]/g, '');
  if (!/^\d{7,15}$/.test(digits)) {
    throw new Error(
      'Invalid phone number. Use international format with country code (7 to 15 digits), e.g. +14155552671.'
    );
  }

  return {
    jid: `${digits}@s.whatsapp.net`,
    defaultLabel: `+${digits}`,
    isGroup: false,
  };
}
