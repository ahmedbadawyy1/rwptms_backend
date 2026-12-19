/**
 * Meeting LiveKit data-channel contract.
 *
 * §3.1 topics and §3.2 server packet envelope follow
 * `00-execution-order-and-contracts.md`. Existing `type` strings stay unchanged;
 * later packets add namespaced `meeting.*` types without removing legacy aliases.
 */

/** LiveKit data topics (contracts §3.1). */
export const MEETING_CONTROL_TOPIC = 'meeting.control' as const;
export const MEETING_CHAT_TOPIC = 'meeting.chat' as const;
export const MEETING_INTENT_TOPIC = 'meeting.intent' as const;
export const MEETING_CAPTIONS_TOPIC = 'meeting.captions' as const;
export const MEETING_POLLS_TOPIC = 'meeting.polls' as const;
export const MEETING_QA_TOPIC = 'meeting.qa' as const;
export const MEETING_REACTIONS_TOPIC = 'meeting.reactions' as const;
export const MEETING_BREAKOUT_TOPIC = 'meeting.breakout' as const;

export const MEETING_CONTROL_TOPICS = [
  MEETING_CONTROL_TOPIC,
  MEETING_CHAT_TOPIC,
  MEETING_INTENT_TOPIC,
  MEETING_CAPTIONS_TOPIC,
  MEETING_POLLS_TOPIC,
  MEETING_QA_TOPIC,
  MEETING_REACTIONS_TOPIC,
  MEETING_BREAKOUT_TOPIC,
] as const;

export type MeetingControlTopic = (typeof MEETING_CONTROL_TOPICS)[number];

export const MEETING_CONTROL_PACKET_VERSION = 1 as const;
export const MEETING_CONTROL_ORIGIN_SERVER = 'server' as const;

/**
 * Server packet envelope (contracts §3.2).
 * `{ v: 1, type, origin: 'server', meetingId, seq, ts, ... }`
 */
export interface MeetingControlServerPacket {
  v: typeof MEETING_CONTROL_PACKET_VERSION;
  type: string;
  origin: typeof MEETING_CONTROL_ORIGIN_SERVER;
  meetingId: string;
  seq: number;
  /** ISO-8601 timestamp. Numeric `tsMs` is kept for clients that still read a number. */
  ts: string | number;
  tsMs?: number;
  [key: string]: unknown;
}

/** Legacy type aliases still emitted on `meeting.control`. */
export const MEETING_CONTROL_LEGACY_HOST_CHANGED = 'host_changed' as const;
export const MEETING_CONTROL_LEGACY_HOST_PROMOTED = 'host_promoted' as const;

export const MEETING_CONTROL_LEGACY_TYPES = {
  HOST_CHANGED: MEETING_CONTROL_LEGACY_HOST_CHANGED,
  HOST_PROMOTED: MEETING_CONTROL_LEGACY_HOST_PROMOTED,
} as const;

export type MeetingControlLegacyType =
  (typeof MEETING_CONTROL_LEGACY_TYPES)[keyof typeof MEETING_CONTROL_LEGACY_TYPES];

/** Namespaced types currently sent by meeting-svc (existing strings preserved). */
export const MEETING_CONTROL_TYPES = {
  SESSION_MOVED: 'meeting.session.moved',
  MUTE_ALL: 'meeting.mute_all',
  UNMUTE_POLICY_CHANGED: 'meeting.unmute_policy_changed',
  PARTICIPANT_MUTED: 'meeting.participant_muted',
  UNMUTE_REQUESTED: 'meeting.unmute_requested',
  PARTICIPANT_KICKED: 'meeting.participant_kicked',
  WAITING_UPDATED: 'meeting.waiting_updated',
  ROOM_LOCKED: 'meeting.room_locked',
  LOCK_CHANGED: 'meeting.lock_changed',
  RECORDING_STATE: 'meeting.recording_state',
  HOST_CHANGED: 'meeting.host_changed',
  HOST_RECONNECTING: 'meeting.host_reconnecting',
  SCREEN_SHARE_STOP: 'meeting.screen_share.stop',
  PRESENTER_CHANGED: 'meeting.presenter_changed',
  ROLE_CHANGED: 'meeting.role_changed',
  CHAT_MESSAGE: 'meeting.chat.message',
  HAND_CHANGED: 'meeting.hand_changed',
  HANDS_LOWERED_ALL: 'meeting.hands_lowered_all',
  REACTION: 'meeting.reaction',
  JOIN_BEFORE_HOST_ADMITTED: 'meeting.join_before_host.admitted',
  ENDED: 'meeting.ended',
  CAPTION: 'meeting.caption',
  TRANSCRIPTION_STATE: 'meeting.transcription.state',
  TRANSCRIPTION_STATE_LEGACY: 'meeting.transcription_state',
  BREAKOUT_OPENED: 'meeting.breakout.opened',
  BREAKOUT_ASSIGNED: 'meeting.breakout.assigned',
  BREAKOUT_MOVED: 'meeting.breakout.moved',
  BREAKOUT_BROADCAST: 'meeting.breakout.broadcast',
  BREAKOUT_WARNING: 'meeting.breakout.warning',
  BREAKOUT_CLOSED: 'meeting.breakout.closed',
  POLL_CREATED: 'meeting.poll.created',
  POLL_LAUNCHED: 'meeting.poll.launched',
  POLL_VOTED: 'meeting.poll.voted',
  POLL_CLOSED: 'meeting.poll.closed',
  QA_SUBMITTED: 'meeting.qa.submitted',
  QA_UPVOTED: 'meeting.qa.upvoted',
  QA_ANSWERED: 'meeting.qa.answered',
  QA_DISMISSED: 'meeting.qa.dismissed',
} as const;

export const MEETING_INTENT_TYPE_PREFIX = 'meeting.intent.' as const;

export const MEETING_REACTION_EMOJIS = [
  '👍',
  '👎',
  '👏',
  '🙌',
  '❤️',
  '😂',
  '😮',
  '🎉',
  '🔥',
  '✅',
] as const;

export type MeetingReactionEmoji = (typeof MEETING_REACTION_EMOJIS)[number];

/**
 * Contract notes
 *
 * C-03 / BE-04: Clients must accept `meeting.control` packets only when
 * `origin === 'server'` (and, after PT-02 / MT-02, LiveKit identity is the
 * server). Envelope fields `v`, `origin`, `seq`, and `ts` are stamped by
 * `sendLivekitRoomData`.
 *
 * Host transfer: automatic promotion no longer rotates `hostSecretHash` and
 * does not put `hostSecret` on `host_promoted` or `host_changed`. Authorization
 * after automatic transfer is server-side participant role + LiveKit grants
 * (BE-08). Explicit hostSecret host routes remain valid for the host who
 * created the meeting.
 *
 * Compatibility: Taskio Meet (`MeetRoomPage`) currently becomes host only when
 * a targeted `host_promoted` packet includes `hostSecret`. Removing that field
 * does change the in-room host UI until MT-02; client code is out of scope for
 * BE-04. There is no successor secret to send because the meeting hash is no
 * longer rotated, and the original creator secret must not be copied onto the
 * data channel. `host_changed` still identifies the new host by `identity`.
 */
export const MEETING_CONTROL_CONTRACT_NOTES = [
  'Clients must ignore meeting.control packets unless origin is server.',
  'Automatic host promotion does not rotate hostSecretHash and does not send hostSecret on the data channel.',
  'Taskio Meet currently reads hostSecret from targeted host_promoted; that field is omitted because no new secret is issued. Original hostSecret routes stay valid for the meeting creator.',
] as const;

export const MEETING_CTRL_SEQ_REDIS_KEY_PREFIX = 'meeting:ctrl-seq:' as const;

export function meetingControlSeqRedisKey(meetingId: string): string {
  return `${MEETING_CTRL_SEQ_REDIS_KEY_PREFIX}${meetingId}`;
}
