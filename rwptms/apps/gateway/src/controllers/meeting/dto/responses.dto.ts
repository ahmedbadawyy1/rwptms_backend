import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';
import {
  MEETING_JOIN_SOURCES,
  MEETING_PARTICIPANT_ROLES,
  MEETING_PARTICIPANT_TYPES,
  MEETING_RSVP_STATUSES,
  MEETING_STATUSES,
} from './meeting.enums';

export class MeetingSettingsResponseDto {
  @ApiPropertyOptional({ example: false })
  muteOnEntry?: boolean;

  @ApiPropertyOptional({ example: 50 })
  maxParticipants?: number;

  @ApiPropertyOptional({ enum: ['everyone', 'host_cohosts', 'host_only'] })
  screenSharePolicy?: 'everyone' | 'host_cohosts' | 'host_only';

  @ApiPropertyOptional({ example: true })
  allowScreenShareTakeover?: boolean;

  @ApiPropertyOptional({ example: true })
  joinBeforeHost?: boolean;
}

export class MeetingParticipantDto {
  @ApiProperty({ example: 'f1e2d3c4-b5a6-7890-fedc-ba0987654321' })
  id!: string;

  @ApiProperty({ enum: MEETING_PARTICIPANT_TYPES, example: 'internal' })
  participantType!: string;

  @ApiPropertyOptional({
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    nullable: true,
  })
  userId!: string | null;

  @ApiPropertyOptional({ example: 'ahmed@company.com', nullable: true })
  email!: string | null;

  @ApiPropertyOptional({ example: 'Ahmed Badawy', nullable: true })
  displayName!: string | null;

  @ApiProperty({ enum: MEETING_PARTICIPANT_ROLES, example: 'attendee' })
  role!: string;

  @ApiProperty({ enum: MEETING_RSVP_STATUSES, example: 'pending' })
  rsvpStatus!: string;

  @ApiProperty({ enum: MEETING_JOIN_SOURCES, example: 'invited' })
  joinSource!: string;

  @ApiPropertyOptional({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    nullable: true,
  })
  invitedBy!: string | null;

  @ApiPropertyOptional({
    example: '2026-06-18T09:00:00.000Z',
    nullable: true,
  })
  invitedAt!: string | null;

  @ApiPropertyOptional({
    example: '2026-06-20T10:05:00.000Z',
    nullable: true,
  })
  joinedAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  leftAt!: string | null;
}

export class MeetingDto {
  @ApiProperty({ example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  id!: string;

  @ApiProperty({ example: 'c4d5e6f7-a8b9-4012-cdef-123456789abc' })
  organizationId!: string;

  @ApiProperty({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  hostUserId!: string;

  @ApiProperty({ example: 'Q2 Sprint Planning' })
  title!: string;

  @ApiPropertyOptional({
    example: 'Review backlog and confirm sprint goals.',
    nullable: true,
  })
  description!: string | null;

  @ApiProperty({ example: '2026-06-20T10:00:00.000Z' })
  startsAt!: string;

  @ApiProperty({ example: '2026-06-20T11:00:00.000Z' })
  endsAt!: string;

  @ApiProperty({ example: 'Africa/Cairo' })
  timezone!: string;

  @ApiProperty({ enum: MEETING_STATUSES, example: 'scheduled' })
  status!: string;

  @ApiProperty({
    example: 'rwptms-meeting-c4d5e6f7-550e8400-e29b-41d4-a716-446655440000',
    description: 'LiveKit room name used when issuing join tokens.',
  })
  livekitRoom!: string;

  @ApiProperty({
    example: 'wss://rtc.example.com',
    description:
      'Public LiveKit signaling URL for lobby warmup (`Room.prepareConnection`). Same value as `LIVEKIT_WS_URL`. Never includes API keys.',
  })
  livekitWsUrl!: string;

  @ApiProperty({
    example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i',
    description: 'Opaque token embedded in the public join URL.',
  })
  joinToken!: string;

  @ApiProperty({
    example: 'http://localhost:5173/meet/join/xK9mP2nQ7rT4vW8yZ1aB3cD5eF6gH7i',
    description:
      'Shareable join URL (built from PUBLIC_APP_URL). For recurring meetings this link is fixed for the whole series.',
  })
  joinUrl!: string;

  @ApiPropertyOptional({
    example: '482913',
    nullable: true,
    description:
      'Plaintext passcode — returned only on create, regenerate, or when enabling passcode. Otherwise null.',
  })
  passcode!: string | null;

  @ApiProperty({ example: true })
  passcodeEnabled!: boolean;

  @ApiProperty({
    example: true,
    description: 'Whether a 15-minute reminder email will be sent to invitees.',
  })
  reminderEmail15MinBefore!: boolean;

  @ApiProperty({ type: MeetingSettingsResponseDto })
  settings!: MeetingSettingsResponseDto;

  @ApiPropertyOptional({
    type: [String],
    example: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
  })
  linkedTaskIds!: string[];

  @ApiPropertyOptional({
    example: 'https://recordings.rwptms.com/meetings/20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    nullable: true,
  })
  recordingUrl!: string | null;

  @ApiPropertyOptional({ example: 1820, nullable: true })
  recordingDurationSec!: number | null;

  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    nullable: true,
    description: 'Series id for recurring meetings (equals the first occurrence / anchor id).',
  })
  seriesId!: string | null;

  @ApiPropertyOptional({
    example: 0,
    nullable: true,
    description: '0-based index within the series; null for one-off meetings.',
  })
  occurrenceIndex!: number | null;

  @ApiProperty({
    example: true,
    description: 'True when this meeting belongs to a recurring series.',
  })
  isRecurring!: boolean;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Recurrence rule from the series anchor (null for one-off meetings).',
    example: {
      frequency: 'weekly',
      interval: 1,
      byWeekday: ['MO', 'WE', 'FR'],
      until: '2026-12-31',
    },
  })
  recurrence!: Record<string, unknown> | null;

  @ApiProperty({ example: '2026-06-18T08:30:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-06-18T08:30:00.000Z' })
  updatedAt!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  cancelledAt!: string | null;

  @ApiPropertyOptional({ example: null, nullable: true })
  endedAt!: string | null;

  @ApiPropertyOptional({ type: [MeetingParticipantDto] })
  participants?: MeetingParticipantDto[];
}

export class MeetingPublicPreviewDto {
  @ApiProperty({ example: 'Q2 Sprint Planning' })
  title!: string;

  @ApiProperty({ example: 'Ahmed Badawy' })
  hostName!: string;

  @ApiProperty({ example: '2026-06-20T10:00:00.000Z' })
  startsAt!: string;

  @ApiProperty({ example: '2026-06-20T11:00:00.000Z' })
  endsAt!: string;

  @ApiProperty({ example: 'Africa/Cairo' })
  timezone!: string;

  @ApiProperty({ enum: MEETING_STATUSES, example: 'scheduled' })
  status!: string;

  @ApiProperty({
    example: true,
    description: 'When true, guest join requires `passcode` in the request body.',
  })
  passcodeEnabled!: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'True when the join token belongs to a recurring series.',
  })
  isRecurring?: boolean;

  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    nullable: true,
  })
  seriesId?: string | null;

  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    description: 'Resolved occurrence id for this join/preview.',
  })
  meetingId?: string;
}

export class LivekitJoinDataDto {
  @ApiProperty({
    example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
    description: 'JWT for @livekit/client — connect with `livekitWsUrl`.',
  })
  livekitToken!: string;

  @ApiProperty({
    example: 'ws://localhost:7880',
    description: 'LiveKit WebSocket URL for the browser/mobile client.',
  })
  livekitWsUrl!: string;

  @ApiProperty({
    example: '2026-12-19T18:00:00.000Z',
    description: 'ISO timestamp when `livekitToken` expires.',
  })
  tokenExpiresAt!: string;
}

export class MeetingJoinDataDto extends LivekitJoinDataDto {
  @ApiProperty({ type: MeetingDto })
  meeting!: MeetingDto;
}

export class MeetingPasscodeDataDto {
  @ApiProperty({
    example: '482913',
    description: 'New numeric passcode — shown once; store securely for the host.',
  })
  passcode!: string;
}

export class MeetingSuccessDataDto {
  @ApiProperty({ example: true })
  success!: boolean;
}

// —— Envelope response DTOs (match gateway wrapResponse shape) ——

export class MeetingResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeetingDto })
  data!: MeetingDto;
}

export class MeetingListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [MeetingDto] })
  data!: MeetingDto[];
}

export class MeetingJoinResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeetingJoinDataDto })
  data!: MeetingJoinDataDto;
}

export class MeetingLivekitJoinResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: LivekitJoinDataDto })
  data!: LivekitJoinDataDto;
}

export class MeetingPublicPreviewResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeetingPublicPreviewDto })
  data!: MeetingPublicPreviewDto;
}

export class MeetingPasscodeResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeetingPasscodeDataDto })
  data!: MeetingPasscodeDataDto;
}

export class MeetingSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MeetingSuccessDataDto })
  data!: MeetingSuccessDataDto;
}
