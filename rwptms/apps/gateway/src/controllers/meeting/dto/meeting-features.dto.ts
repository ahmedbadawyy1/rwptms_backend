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
} from 'class-validator';
import { Transform } from 'class-transformer';

export class SendMeetingChatDto {
  @ApiProperty({ example: 'Hello everyone' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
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
}
