import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  MEETING_LIST_FILTERS,
  MEETING_RECURRENCE_FREQUENCIES,
  MEETING_RECURRENCE_WEEKDAYS,
  MEETING_UPDATE_SCOPES,
} from './meeting.enums';

export class MeetingSettingsDto {
  @ApiPropertyOptional({
    example: false,
    description: 'Mute participants when they join the LiveKit room.',
  })
  @IsOptional()
  @IsBoolean()
  muteOnEntry?: boolean;

  @ApiPropertyOptional({
    example: 50,
    description: 'Maximum concurrent participants (default 200).',
  })
  @IsOptional()
  maxParticipants?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Host locked room — no new joiners.' })
  @IsOptional()
  @IsBoolean()
  locked?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'When false, non-host joiners wait until a host or co-host is present. Default true.',
  })
  @IsOptional()
  @IsBoolean()
  joinBeforeHost?: boolean;

  @ApiPropertyOptional({
    enum: ['everyone', 'host_cohosts', 'host_only'],
    default: 'everyone',
    description: 'Who may publish screen share.',
  })
  @IsOptional()
  @IsIn(['everyone', 'host_cohosts', 'host_only'])
  screenSharePolicy?: 'everyone' | 'host_cohosts' | 'host_only';

  @ApiPropertyOptional({
    default: true,
    description: 'When true, host/co-host may take over an active screen share.',
  })
  @IsOptional()
  @IsBoolean()
  allowScreenShareTakeover?: boolean;
}

export class MeetingRecurrenceDto {
  @ApiProperty({
    enum: MEETING_RECURRENCE_FREQUENCIES,
    example: 'weekly',
    description: 'How often the meeting repeats.',
  })
  @IsIn([...MEETING_RECURRENCE_FREQUENCIES])
  frequency!: (typeof MEETING_RECURRENCE_FREQUENCIES)[number];

  @ApiPropertyOptional({
    example: 1,
    default: 1,
    description: 'Repeat every N periods (e.g. every 2 weeks).',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  interval?: number;

  @ApiPropertyOptional({
    enum: MEETING_RECURRENCE_WEEKDAYS,
    isArray: true,
    example: ['MO', 'WE', 'FR'],
    description: 'For weekly frequency only — days of the week (UTC weekday).',
  })
  @IsOptional()
  @IsArray()
  @IsIn([...MEETING_RECURRENCE_WEEKDAYS], { each: true })
  byWeekday?: (typeof MEETING_RECURRENCE_WEEKDAYS)[number][];

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Last occurrence date (YYYY-MM-DD). Required if `count` is omitted.',
  })
  @IsOptional()
  @IsString()
  until?: string;

  @ApiPropertyOptional({
    example: 12,
    description: 'Max number of occurrences (2–52). Required if `until` is omitted.',
  })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(52)
  count?: number;
}

export class CreateMeetingDto {
  @ApiProperty({
    example: 'Q2 Sprint Planning',
    description: 'Meeting title shown in calendar invites and the join lobby.',
    maxLength: 255,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @ApiPropertyOptional({
    example: 'Review backlog, assign owners, and confirm sprint goals.',
    description: 'Optional agenda or notes included in invitation emails.',
    maxLength: 5000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  @ApiProperty({
    example: '2026-06-20T10:00:00.000Z',
    description: 'Scheduled start time (ISO 8601, UTC recommended).',
  })
  @IsISO8601()
  startsAt!: string;

  @ApiProperty({
    example: '2026-06-20T11:00:00.000Z',
    description: 'Scheduled end time (ISO 8601). Must be after `startsAt`.',
  })
  @IsISO8601()
  endsAt!: string;

  @ApiPropertyOptional({
    example: 'Africa/Cairo',
    description: 'IANA timezone used in emails and calendar attachments.',
    default: 'UTC',
  })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({
    example: false,
    default: false,
    description:
      'When true, joiners must enter a numeric passcode. When false (default), the join link alone is sufficient.',
  })
  @IsOptional()
  @IsBoolean()
  passcodeEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'When true, non-host joiners wait for host admit before LiveKit.',
  })
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    default: false,
    description:
      'When true, all invited participants receive an email reminder ~15 minutes before each occurrence `startsAt`.',
  })
  @IsOptional()
  @IsBoolean()
  reminderEmail15MinBefore?: boolean;

  @ApiPropertyOptional({
    type: MeetingRecurrenceDto,
    description:
      'Optional recurrence. Creates a series with one fixed join link for every occurrence. ' +
      'Requires `until` and/or `count`.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => MeetingRecurrenceDto)
  recurrence?: MeetingRecurrenceDto;

  @ApiPropertyOptional({
    type: [String],
    example: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
    description: 'Org member user IDs to invite immediately (from GET /v1/users/org-peers).',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  participantUserIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['client@acme.com', 'vendor@partner.io'],
    description: 'External guest emails — no RWPTMS account required to join.',
  })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  externalEmails?: string[];

  @ApiPropertyOptional({ type: MeetingSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MeetingSettingsDto)
  settings?: MeetingSettingsDto;
}

export class UpdateMeetingDto {
  @ApiPropertyOptional({ example: 'Q2 Sprint Planning (rescheduled)' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    example: 'Moved to afternoon — same agenda.',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string | null;

  @ApiPropertyOptional({ example: '2026-06-21T14:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  startsAt?: string;

  @ApiPropertyOptional({ example: '2026-06-21T15:00:00.000Z' })
  @IsOptional()
  @IsISO8601()
  endsAt?: string;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @IsString()
  timezone?: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Toggle passcode requirement. Enabling returns a new passcode once in the response.',
  })
  @IsOptional()
  @IsBoolean()
  passcodeEnabled?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: 'Enable or disable the 15-minute email reminder.',
  })
  @IsOptional()
  @IsBoolean()
  reminderEmail15MinBefore?: boolean;

  @ApiPropertyOptional({ type: MeetingSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MeetingSettingsDto)
  settings?: MeetingSettingsDto;

  @ApiPropertyOptional({
    enum: MEETING_UPDATE_SCOPES,
    example: 'series',
    description:
      'For recurring meetings: `series` updates the series (default) or `this` updates only this occurrence. ' +
      'Ignored for one-off meetings.',
  })
  @IsOptional()
  @IsIn([...MEETING_UPDATE_SCOPES])
  scope?: (typeof MEETING_UPDATE_SCOPES)[number];
}

export class MeetingLinksPatchDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['a1b2c3d4-e5f6-7890-abcd-ef1234567890'],
    description: 'Task IDs linked to this meeting context.',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  linkedTaskIds?: string[];

  @ApiPropertyOptional({
    example: 'https://recordings.rwptms.com/meetings/20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    nullable: true,
  })
  @IsOptional()
  @IsUrl({ require_tld: false }, { message: 'recordingUrl must be a valid URL' })
  recordingUrl?: string | null;

  @ApiPropertyOptional({ example: 1820, nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  recordingDurationSec?: number | null;
}

export class ListMeetingsQueryDto {
  @ApiPropertyOptional({
    enum: MEETING_LIST_FILTERS,
    example: 'upcoming',
    description:
      '`upcoming` — scheduled/live meetings ending in the future. `past` — ended/cancelled or past end time.',
  })
  @IsOptional()
  @IsIn([...MEETING_LIST_FILTERS])
  filter?: 'upcoming' | 'past';
}

export class CancelMeetingQueryDto {
  @ApiPropertyOptional({
    enum: MEETING_UPDATE_SCOPES,
    example: 'this',
    description:
      'For recurring meetings: `this` cancels only this occurrence (default), `series` cancels the whole series.',
  })
  @IsOptional()
  @IsIn([...MEETING_UPDATE_SCOPES])
  scope?: (typeof MEETING_UPDATE_SCOPES)[number];
}

export class AddMeetingParticipantsDto {
  @ApiPropertyOptional({
    type: [String],
    example: ['b2c3d4e5-f6a7-8901-bcde-f12345678901'],
    description: 'Active org member IDs. Works while meeting status is `scheduled` or `live`.',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  userIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    example: ['guest@example.com'],
    description: 'External emails — invitation email sent immediately with join link.',
  })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  emails?: string[];
}

export class JoinDeviceDto {
  @ApiPropertyOptional({ example: 'iPhone', maxLength: 80 })
  @IsOptional()
  @IsString()
  @MaxLength(80)
  label?: string;

  @ApiPropertyOptional({
    enum: ['web', 'ios', 'android', 'desktop', 'unknown'],
    example: 'ios',
  })
  @IsOptional()
  @IsIn(['web', 'ios', 'android', 'desktop', 'unknown'])
  platform?: 'web' | 'ios' | 'android' | 'desktop' | 'unknown';
}

export class JoinMeetingDto {
  @ApiPropertyOptional({
    example: '482913',
    description:
      'Required when `passcodeEnabled` is true on the meeting. Omit when the meeting is link-only.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  passcode?: string;

  @ApiPropertyOptional({
    enum: ['auto', 'switch', 'additional'],
    example: 'switch',
    description:
      '`auto` (default): join if not already in; 409 ALREADY_IN_MEETING if another device is connected. ' +
      '`switch`: move the meeting to this device (primary). ' +
      '`additional`: keep both devices; this device joins muted.',
  })
  @IsOptional()
  @IsIn(['auto', 'switch', 'additional'])
  mode?: 'auto' | 'switch' | 'additional';

  @ApiPropertyOptional({
    description: 'Device metadata for multi-device sessions.',
    example: { label: 'iPhone', platform: 'ios' },
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => JoinDeviceDto)
  device?: JoinDeviceDto;
}

export class RefreshMeetingTokenDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Device session id returned by join.',
  })
  @IsUUID()
  sessionId!: string;
}

export class RefreshMeetTokenDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Optional device session id when the Meet user also has one.',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string;
}

export class RefreshPublicMeetingTokenDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({
    description: 'Session secret returned by guest/host join.',
  })
  @IsOptional()
  @IsString()
  @MinLength(16)
  sessionSecret?: string;

  @ApiPropertyOptional({
    description: 'Admitted waiting-room ticket id, accepted as guest proof.',
  })
  @IsOptional()
  @IsString()
  ticketId?: string;

  @ApiPropertyOptional({
    description:
      'Waiting-room ticket secret. Required whenever refresh uses ticketId.',
  })
  @IsOptional()
  @IsString()
  ticketSecret?: string;

  @ApiPropertyOptional({
    description: 'Host secret for public host refresh.',
  })
  @IsOptional()
  @IsString()
  hostSecret?: string;

  @ApiPropertyOptional({
    description: 'Signed anonymous-guest device token issued on first join.',
  })
  @IsOptional()
  @IsString()
  guestDeviceToken?: string;
}

export class ScreenShareClaimDto {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Device session id from join. Required for workspace JWT claim/release.',
  })
  @IsOptional()
  @IsUUID()
  sessionId?: string;
}

export class ScreenSharePolicyDto {
  @ApiPropertyOptional({ enum: ['everyone', 'host_cohosts', 'host_only'] })
  @IsOptional()
  @IsIn(['everyone', 'host_cohosts', 'host_only'])
  screenSharePolicy?: 'everyone' | 'host_cohosts' | 'host_only';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowScreenShareTakeover?: boolean;
}

export class SessionPingDto {
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  micEnabled?: boolean;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  cameraEnabled?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  speakerEnabled?: boolean;
}

export class PromoteCohostDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;
}

export class GuestJoinMeetingDto {
  @ApiProperty({
    example: 'Jane Guest',
    description: 'Display name shown to other participants in the LiveKit room.',
    maxLength: 120,
  })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  displayName!: string;

  @ApiPropertyOptional({
    example: 'jane.guest@acme.com',
    description: 'Optional — used to match an existing invited participant row.',
  })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    example: '482913',
    description: 'Required when the meeting has `passcodeEnabled: true`.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(12)
  passcode?: string;

  @ApiPropertyOptional({
    description:
      'Signed guest device token from a previous join. Also accepted via the taskio_meet_guest cookie.',
  })
  @IsOptional()
  @IsString()
  guestDeviceToken?: string;
}
