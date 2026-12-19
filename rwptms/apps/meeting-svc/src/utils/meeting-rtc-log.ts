import type { Logger } from '@nestjs/common';

export type MeetingRtcLogFields = {
  event: string;
  meetingId: string;
  participantId?: string | null;
  identity?: string | null;
  [key: string]: unknown;
};

/** Nest prints objects with util.inspect; stringify so join/leave/host logs are JSON. */
export function logMeetingRtc(
  logger: Logger,
  fields: MeetingRtcLogFields,
  level: 'log' | 'warn' | 'error' = 'log',
): void {
  const line = JSON.stringify({
    participantId: fields.participantId ?? null,
    identity: fields.identity ?? null,
    ...fields,
  });
  logger[level](line);
}
