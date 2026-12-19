export const MEETING_STATUSES = ['scheduled', 'live', 'ended', 'cancelled'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const MEETING_KINDS = ['scheduled', 'instant'] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];

/** Default duration for instant meetings when host does not specify end time. */
export const INSTANT_MEETING_DURATION_MINUTES = 60;

/**
 * Synthetic org for Google Meet–style no-login meetings on Taskio Meet.
 * Portal org meetings are unchanged; this id is only used by public create.
 */
export const PERSONAL_MEET_ORG_ID = '00000000-0000-4000-a000-000000000001';

export const TASKIO_IDENTITY_PROVIDERS = [
  'LOCAL',
  'GOOGLE',
  'MICROSOFT',
] as const;
export type TaskioIdentityProvider = (typeof TASKIO_IDENTITY_PROVIDERS)[number];

export const PARTICIPANT_IDENTITY_TYPES = [
  'TASKIO_USER',
  'EXTERNAL_AUTHENTICATED',
  'GUEST',
] as const;
export type ParticipantIdentityType = (typeof PARTICIPANT_IDENTITY_TYPES)[number];

export const PARTICIPANT_LIFECYCLE_STATUSES = [
  'invited',
  'waiting',
  'admitted',
  'joined',
  'left',
  'rejected',
  'kicked',
] as const;
export type ParticipantLifecycleStatus =
  (typeof PARTICIPANT_LIFECYCLE_STATUSES)[number];

export const MEET_ACCESS_MODES = [
  'taskio_only',
  'invited_only',
  'anyone_with_link',
  'anyone_with_link_approval',
] as const;
export type MeetAccessMode = (typeof MEET_ACCESS_MODES)[number];

export interface MeetingAccessPolicy {
  mode: MeetAccessMode;
  allowGuests: boolean;
  allowExternalWithoutAccount: boolean;
  requireAuthentication: boolean;
}

export const DEFAULT_MEET_ACCESS_POLICY: MeetingAccessPolicy = {
  mode: 'anyone_with_link_approval',
  allowGuests: true,
  allowExternalWithoutAccount: true,
  requireAuthentication: false,
};

export const INVITATION_STATUSES = [
  'pending',
  'accepted',
  'declined',
  'expired',
] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const PARTICIPANT_TYPES = ['internal', 'external'] as const;
export type ParticipantType = (typeof PARTICIPANT_TYPES)[number];

export const PARTICIPANT_ROLES = ['host', 'co_host', 'attendee'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const RSVP_STATUSES = ['pending', 'accepted', 'declined'] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];

export const JOIN_SOURCES = ['invited', 'link'] as const;
export type JoinSource = (typeof JOIN_SOURCES)[number];

export const SCREEN_SHARE_POLICIES = [
  'everyone',
  'host_cohosts',
  'host_only',
] as const;
export type ScreenSharePolicy = (typeof SCREEN_SHARE_POLICIES)[number];

export interface MeetingSettings {
  muteOnEntry?: boolean;
  maxParticipants?: number;
  /** Host admit before LiveKit token (Google Meet waiting room). */
  waitingRoomEnabled?: boolean;
  /** Host locked room — no new joiners while live. */
  locked?: boolean;
  /**
   * When false, non-host joiners wait until a host or co-host is present.
   * Default true preserves join-before-host.
   */
  joinBeforeHost?: boolean;
  /** Who may publish screen share. Default `everyone`. */
  screenSharePolicy?: ScreenSharePolicy;
  /** Host/co-host may take the presenter lock from the current sharer. Default true. */
  allowScreenShareTakeover?: boolean;
  /**
   * Who may read the transcript and minutes.
   * Default `org`: host/co-host plus workspace org members.
   */
  transcriptAccess?: 'hosts' | 'org' | 'participants';
  /** When false, participants cannot return to main while breakouts are open. Default true. */
  allowBreakoutReturn?: boolean;
}

export type {
  MeetingRecurrenceRule,
  RecurrenceFrequency,
  RecurrenceWeekday,
} from '../utils/meeting-recurrence';

export {
  RECURRENCE_FREQUENCIES,
  RECURRENCE_WEEKDAYS,
  RECURRENCE_SPAWN_WINDOW_MS,
  MAX_RECURRENCE_COUNT,
  MAX_RECURRENCE_HORIZON_DAYS,
} from '../utils/meeting-recurrence';

export const MEETING_UPDATE_SCOPES = ['this', 'series'] as const;
export type MeetingUpdateScope = (typeof MEETING_UPDATE_SCOPES)[number];

export const DEFAULT_MAX_PARTICIPANTS = 200;
export const JOIN_WINDOW_MINUTES_BEFORE = 15;
export const MEETING_SESSION_GRACE_MINUTES = 10;
/** Host disconnect grace before successor transfer (BE-08). */
export const MEET_HOST_GRACE_SECONDS = 15;
export const MEET_HOST_TRANSFER_LOCK_MS = 5000;
export const MEET_HOST_TRANSFER_METRIC_KEY = 'metrics:meeting.host_transfer';
export const MEETING_CHAT_HISTORY_LIMIT = 200;
export const MEETING_CHAT_AUDIT_RETENTION_HOURS = 72;
export const MEETING_ATTACHMENT_MAX_BYTES = 25 * 1024 * 1024;
export const MEETING_ATTACHMENT_RETENTION_DAYS = 30;
export const MEETING_WHITEBOARD_RETENTION_DAYS = 90;
export const MEETING_ATTACHMENT_MIME_ALLOWLIST = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
  'image/png',
  'image/jpeg',
  'text/plain',
  'text/markdown',
] as const;

export const CHAT_MESSAGE_TYPES = ['text', 'system', 'attachment'] as const;
export type ChatMessageType = (typeof CHAT_MESSAGE_TYPES)[number];

export const SCAN_STATUSES = ['pending', 'clean', 'flagged'] as const;
export type ScanStatus = (typeof SCAN_STATUSES)[number];

export const RECORDING_EVENT_TYPES = ['recording_started', 'recording_stopped'] as const;
export type RecordingEventType = (typeof RECORDING_EVENT_TYPES)[number];

export const ENGAGEMENT_EVENT_TYPES = ['reaction', 'hand_raised', 'hand_lowered'] as const;
export type EngagementEventType = (typeof ENGAGEMENT_EVENT_TYPES)[number];

export const EXPORT_FORMATS = ['md', 'txt', 'docx', 'pdf'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_DELIVERIES = ['download', 'email'] as const;
export type ExportDelivery = (typeof EXPORT_DELIVERIES)[number];
