import type { MeetingSettings, ScreenSharePolicy } from '../constants/meeting.enums';
import { SCREEN_SHARE_POLICIES } from '../constants/meeting.enums';

export function resolveScreenSharePolicy(
  settings?: MeetingSettings | null,
): ScreenSharePolicy {
  const raw = settings?.screenSharePolicy;
  return SCREEN_SHARE_POLICIES.includes(raw as ScreenSharePolicy)
    ? (raw as ScreenSharePolicy)
    : 'everyone';
}

export function allowScreenShareTakeover(
  settings?: MeetingSettings | null,
): boolean {
  return settings?.allowScreenShareTakeover !== false;
}

export function canRoleShareScreen(
  role: string | null | undefined,
  policy: ScreenSharePolicy,
): boolean {
  if (policy === 'everyone') return true;
  if (policy === 'host_cohosts') {
    return role === 'host' || role === 'co_host';
  }
  return role === 'host';
}

export function isMeetingModeratorRole(
  role: string | null | undefined,
): boolean {
  return role === 'host' || role === 'co_host';
}

/**
 * Central LiveKit publish grants (BE-17 + BE-22 mic rules).
 * Hosts and co-hosts keep microphone even when unmute is locked.
 */
export function computeMeetingPublishSources(opts: {
  role: string | null | undefined;
  allowParticipantsToUnmute: boolean;
  mutedByHost?: boolean;
  screenSharePolicy: ScreenSharePolicy;
}): string[] {
  const isModerator = isMeetingModeratorRole(opts.role);
  const allowMic =
    isModerator ||
    (opts.allowParticipantsToUnmute !== false && !opts.mutedByHost);
  const sources = ['camera'];
  if (allowMic) sources.push('microphone');
  if (canRoleShareScreen(opts.role, opts.screenSharePolicy)) {
    sources.push('screen_share', 'screen_share_audio');
  }
  return sources;
}

/**
 * Join-time media defaults. Additional devices stay all-off.
 * muteOnEntry mutes non-host/co-host joiners only.
 */
export function computeMeetingMediaDefaults(opts: {
  joinMode?: string | null;
  role: string | null | undefined;
  muteOnEntry?: boolean;
}): { microphone: boolean; camera: boolean; speaker: boolean } {
  if (opts.joinMode === 'additional') {
    return { microphone: false, camera: false, speaker: false };
  }
  const muteMic =
    opts.muteOnEntry === true && !isMeetingModeratorRole(opts.role);
  return {
    microphone: !muteMic,
    camera: true,
    speaker: true,
  };
}

export function isScreenShareSource(source: unknown): boolean {
  const value = String(source ?? '')
    .trim()
    .toLowerCase()
    .replace(/-/g, '_');
  return (
    value === 'screen_share' ||
    value === 'screen_share_audio' ||
    value === 'screenshare' ||
    value === '3' ||
    value === '4'
  );
}
