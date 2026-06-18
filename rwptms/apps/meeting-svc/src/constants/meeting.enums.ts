export const MEETING_STATUSES = ['scheduled', 'live', 'ended', 'cancelled'] as const;
export type MeetingStatus = (typeof MEETING_STATUSES)[number];

export const PARTICIPANT_TYPES = ['internal', 'external'] as const;
export type ParticipantType = (typeof PARTICIPANT_TYPES)[number];

export const PARTICIPANT_ROLES = ['host', 'attendee'] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const RSVP_STATUSES = ['pending', 'accepted', 'declined'] as const;
export type RsvpStatus = (typeof RSVP_STATUSES)[number];

export const JOIN_SOURCES = ['invited', 'link'] as const;
export type JoinSource = (typeof JOIN_SOURCES)[number];

export interface MeetingSettings {
  muteOnEntry?: boolean;
  maxParticipants?: number;
}

export const DEFAULT_MAX_PARTICIPANTS = 50;
export const JOIN_WINDOW_MINUTES_BEFORE = 15;
