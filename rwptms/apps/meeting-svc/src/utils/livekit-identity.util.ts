export type LivekitIdentityKind =
  | 'portal_user'
  | 'portal_device'
  | 'guest'
  | 'meet_host'
  | 'meet_user'
  | 'legacy_user';

export interface ParsedLivekitIdentity {
  kind: LivekitIdentityKind;
  userId?: string;
  sessionId?: string;
  participantId?: string;
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuid(value: string | null | undefined): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * Parse a LiveKit participant identity without changing minted formats.
 * Unknown / malformed values fall through as legacy_user so callers can
 * refuse to query uuid columns unless `isUuid` passes.
 */
export function parseLivekitIdentity(identity: string): ParsedLivekitIdentity {
  const raw = typeof identity === 'string' ? identity.trim() : '';
  if (!raw) {
    return { kind: 'legacy_user', userId: '' };
  }

  if (raw.startsWith('guest-')) {
    return { kind: 'guest', participantId: raw.slice('guest-'.length) };
  }

  if (raw.startsWith('host-')) {
    return { kind: 'meet_host', participantId: raw.slice('host-'.length) };
  }

  if (raw.startsWith('user-')) {
    return { kind: 'meet_user', participantId: raw.slice('user-'.length) };
  }

  if (raw.startsWith('u:')) {
    const rest = raw.slice(2);
    const marker = rest.indexOf(':s:');
    if (marker >= 0) {
      return {
        kind: 'portal_device',
        userId: rest.slice(0, marker),
        sessionId: rest.slice(marker + 3),
      };
    }
    return { kind: 'portal_user', userId: rest };
  }

  return { kind: 'legacy_user', userId: raw };
}
