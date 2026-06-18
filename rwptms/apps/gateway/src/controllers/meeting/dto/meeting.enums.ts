export const MEETING_STATUSES = [
  'scheduled',
  'live',
  'ended',
  'cancelled',
] as const;

export const MEETING_PARTICIPANT_TYPES = ['internal', 'external'] as const;

export const MEETING_PARTICIPANT_ROLES = ['host', 'attendee'] as const;

export const MEETING_RSVP_STATUSES = ['pending', 'accepted', 'declined'] as const;

export const MEETING_JOIN_SOURCES = ['invited', 'link'] as const;

export const MEETING_LIST_FILTERS = ['upcoming', 'past'] as const;
