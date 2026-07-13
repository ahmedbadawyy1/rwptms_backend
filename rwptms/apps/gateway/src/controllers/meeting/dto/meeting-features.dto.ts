import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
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

export class SendMeetingChatDto {
  @ApiProperty({ example: 'Hello everyone' })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

export class ExportMeetingContentDto {
  @ApiPropertyOptional({ enum: ['md', 'txt', 'docx', 'pdf'], default: 'md' })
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
