import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export class SendMeetingChatDto {
  @ApiProperty({ example: 'Hello everyone' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  replyTo?: string;
}

export class ExportMeetingContentDto {
  @ApiPropertyOptional({ enum: ['md', 'txt', 'docx', 'pdf'], default: 'pdf' })
  @IsOptional()
  @IsIn(['md', 'txt', 'docx', 'pdf'])
  format?: 'md' | 'txt' | 'docx' | 'pdf';

  @ApiPropertyOptional({ enum: ['download', 'email'], default: 'download' })
  @IsOptional()
  @IsIn(['download', 'email'])
  delivery?: 'download' | 'email';

  @ApiPropertyOptional({
    type: [String],
    description: 'Email recipients (defaults to invite list)',
  })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  recipients?: string[];

  @ApiPropertyOptional({
    type: [String],
    description: 'Extra external emails not on the invite list',
  })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  extraRecipients?: string[];
}

export class RecordingEventDto {
  @ApiProperty({ enum: ['recording_started', 'recording_stopped'] })
  @IsIn(['recording_started', 'recording_stopped'])
  eventType!: 'recording_started' | 'recording_stopped';
}

export class EngagementEventDto {
  @ApiProperty({ enum: ['reaction', 'hand_raised', 'hand_lowered'] })
  @IsIn(['reaction', 'hand_raised', 'hand_lowered'])
  eventType!: 'reaction' | 'hand_raised' | 'hand_lowered';

  @ApiPropertyOptional({ example: '👏' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  emoji?: string;
}

export class AttachmentPresignDto {
  @ApiProperty({ example: 'spec.pdf' })
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  fileName!: string;

  @ApiProperty({ example: 'application/pdf' })
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  mimeType!: string;

  @ApiProperty({ example: 102400 })
  @IsInt()
  @Min(1)
  @Max(25 * 1024 * 1024)
  sizeBytes!: number;
}

export class GuestChatDto {
  @ApiProperty({ example: 'Hello from guest' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(255)
  displayName?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  replyTo?: string;
}

export class SetMeetingHandDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  raised!: boolean;
}

export class SendMeetingReactionDto {
  @ApiProperty({ example: '👏' })
  @IsString()
  @MinLength(1)
  @MaxLength(16)
  emoji!: string;
}

export class GuestMeetingActorDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(16)
  sessionSecret!: string;
}

export class GuestSetMeetingHandDto extends GuestMeetingActorDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  raised!: boolean;
}

export class GuestSendMeetingReactionDto extends GuestMeetingActorDto {
  @ApiProperty({ example: '👏' })
  @IsString()
  @MinLength(1)
  @MaxLength(16)
  emoji!: string;
}

export class GuestAttachmentPresignDto extends AttachmentPresignDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;
}

export class LiveDocWriteRequestDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({ example: 'Alex Guest' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  displayName?: string;
}

export class LiveDocGrantWriteDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;
}

export class StopRecordingDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  recordingId?: string;
}

export class MuteAllDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'When true (default), participants may unmute themselves after mute-all. Set false to lock unmute.',
    default: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  allowParticipantsToUnmute: boolean = true;
}

export class AllowUnmuteDto {
  @ApiPropertyOptional({
    example: true,
    description: 'When true, participants may unmute themselves.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  allowed?: boolean;

  /** Alias accepted for FE convenience (same meaning as `allowed`). */
  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return undefined;
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  allowParticipantsToUnmute?: boolean;
}

export class ModerateParticipantDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined || value === null || value === '') return true;
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1') return true;
    if (value === 'false' || value === '0') return false;
    return value;
  })
  @IsBoolean()
  lockUnmute?: boolean;

  @ApiPropertyOptional({
    example: false,
    description: 'When true, also ban the participant from rejoining.',
  })
  @IsOptional()
  @IsBoolean()
  ban?: boolean;
}

export class TranscriptSegmentDto {
  @ApiPropertyOptional({ example: 'u:11111111-1111-4111-a111-111111111111' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  speakerIdentity?: string;

  @ApiPropertyOptional({ example: 'Ada' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  speakerName?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({ example: 1200 })
  @IsOptional()
  @IsInt()
  @Min(0)
  startMs?: number;

  @ApiPropertyOptional({ example: 2400 })
  @IsOptional()
  @IsInt()
  @Min(0)
  endMs?: number;

  @ApiPropertyOptional({ example: 'en' })
  @IsOptional()
  @IsString()
  @MaxLength(16)
  language?: string;

  @ApiProperty({ example: 'We agreed to ship on Friday.' })
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  text!: string;

  @ApiPropertyOptional({
    default: true,
    description: 'Final segments are persisted. Interim segments are broadcast only.',
  })
  @IsOptional()
  @IsBoolean()
  isFinal?: boolean;
}

export class MeetingTelemetryDto {
  @ApiPropertyOptional({ example: 420, description: 'Time to first media in milliseconds.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(600000)
  ttfmMs?: number;

  @ApiPropertyOptional({ example: 1, description: 'LiveKit reconnect count since join.' })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  reconnects?: number;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(256)
  sessionSecret?: string;
}

export class BreakoutAssignmentDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty({ example: 1, description: '1-based breakout index' })
  @IsInt()
  @Min(1)
  @Max(50)
  roomIndex!: number;
}

export class CreateBreakoutsDto {
  @ApiProperty({ example: 3, minimum: 1, maximum: 50 })
  @IsInt()
  @Min(1)
  @Max(50)
  count!: number;

  @ApiProperty({ enum: ['manual', 'auto'] })
  @IsIn(['manual', 'auto'])
  assignmentMode!: 'manual' | 'auto';

  @ApiPropertyOptional({ example: 600, description: 'Auto-close after this many seconds' })
  @IsOptional()
  @IsInt()
  @Min(60)
  @Max(14400)
  durationSec?: number;

  @ApiPropertyOptional({ example: 60 })
  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(600)
  warningSec?: number;

  @ApiPropertyOptional({ type: [BreakoutAssignmentDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => BreakoutAssignmentDto)
  assignments?: BreakoutAssignmentDto[];
}

export class MoveBreakoutDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty({
    example: 2,
    description: '1-based breakout index, or 0 to keep the participant in the main room',
  })
  @IsInt()
  @Min(0)
  @Max(50)
  roomIndex!: number;
}

export class BroadcastBreakoutDto {
  @ApiProperty({ example: 'Two minutes remaining' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  message!: string;
}

export class GuestBreakoutProofDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  sessionSecret!: string;
}

export class HostCreateBreakoutsDto extends CreateBreakoutsDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}

export class HostMoveBreakoutDto extends MoveBreakoutDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}

export class HostBroadcastBreakoutDto extends BroadcastBreakoutDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}

export class CreateMeetingPollDto {
  @ApiProperty({ example: 'Ship this week?' })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  prompt!: string;

  @ApiProperty({ enum: ['single', 'multi'] })
  @IsIn(['single', 'multi'])
  choiceType!: 'single' | 'multi';

  @ApiProperty({ type: [String], example: ['Yes', 'No'] })
  @IsArray()
  @IsString({ each: true })
  @MinLength(1, { each: true })
  @MaxLength(200, { each: true })
  options!: string[];

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'When true, participants see live tallies before the poll closes.',
  })
  @IsOptional()
  @IsBoolean()
  shareResults?: boolean;
}

export class VoteMeetingPollDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @IsUUID('4', { each: true })
  optionIds!: string[];
}

export class GuestVoteMeetingPollDto extends VoteMeetingPollDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  sessionSecret!: string;
}

export class SubmitMeetingQuestionDto {
  @ApiProperty({ example: 'When is the launch?' })
  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  body!: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  anonymous?: boolean;
}

export class GuestSubmitMeetingQuestionDto extends SubmitMeetingQuestionDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;

  @ApiProperty()
  @IsString()
  @MinLength(8)
  @MaxLength(256)
  sessionSecret!: string;
}

export class AnswerMeetingQuestionDto {
  @ApiProperty({ example: 'Next Friday.' })
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  answer!: string;
}

export class HostCreateMeetingPollDto extends CreateMeetingPollDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}

export class HostAnswerMeetingQuestionDto extends AnswerMeetingQuestionDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}
