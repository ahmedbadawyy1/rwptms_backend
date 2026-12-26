import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  IsIn,
  IsUUID,
  ValidateIf,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateInstantMeetingDto {
  @ApiPropertyOptional({ example: 'Quick sync', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'When false (default), open link/code join without passcode.',
  })
  @IsOptional()
  @IsBoolean()
  passcodeEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Host admit before LiveKit (default on for instant).' })
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  muteOnEntry?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'When false, non-host joiners wait until a host or co-host is present.',
  })
  @IsOptional()
  @IsBoolean()
  joinBeforeHost?: boolean;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(500)
  maxParticipants?: number;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  participantUserIds?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  externalEmails?: string[];
}

/** No-login Taskio Meet create (Google Meet–style). Portal JWT create is unchanged. */
export class CreatePublicInstantMeetingDto {
  @ApiPropertyOptional({ example: 'Quick sync', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({
    example: 'Alex',
    description: 'Host display name shown to guests.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  displayName?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  passcodeEnabled?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  muteOnEntry?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'When false, non-host joiners wait until a host or co-host is present.',
  })
  @IsOptional()
  @IsBoolean()
  joinBeforeHost?: boolean;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(500)
  maxParticipants?: number;
}

/** No-login scheduled meeting (Taskio Meet). Portal JWT schedule is unchanged. */
export class CreatePublicScheduledMeetingDto {
  @ApiPropertyOptional({ example: 'Weekly sync', maxLength: 255 })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ example: 'Alex' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  displayName?: string;

  @ApiProperty({ example: '2026-10-02T14:00:00.000Z' })
  @IsISO8601()
  startsAt!: string;

  @ApiProperty({ example: '2026-10-02T15:00:00.000Z' })
  @IsISO8601()
  endsAt!: string;

  @ApiPropertyOptional({ example: 'Asia/Dubai' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  passcodeEnabled?: boolean;

  @ApiPropertyOptional({
    description: 'Host admit before LiveKit. Defaults on for public schedule.',
  })
  @IsOptional()
  @IsBoolean()
  waitingRoomEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  muteOnEntry?: boolean;

  @ApiPropertyOptional({
    default: true,
    description:
      'When false, non-host joiners wait until a host or co-host is present.',
  })
  @IsOptional()
  @IsBoolean()
  joinBeforeHost?: boolean;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(500)
  maxParticipants?: number;
}

export class HostClaimDto {
  @ApiProperty({ description: 'Host secret returned once from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;

  @ApiPropertyOptional({ example: 'Alex' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  displayName?: string;
}

export class HostSecretDto {
  @ApiProperty({ description: 'Host secret from public create.' })
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret!: string;
}

/** Waiting-room host actions: original hostSecret, or the active host/co-host session. */
export class HostWaitingAuthDto {
  @ApiPropertyOptional({ description: 'Host secret from public create.' })
  @ValidateIf((body: HostWaitingAuthDto) => !body.participantId && !body.sessionSecret)
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  hostSecret?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @ValidateIf((body: HostWaitingAuthDto) => !body.hostSecret)
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional()
  @ValidateIf((body: HostWaitingAuthDto) => !body.hostSecret)
  @IsString()
  @MinLength(16)
  @MaxLength(128)
  sessionSecret?: string;
}

export class HostScreenSharePolicyDto extends HostSecretDto {
  @ApiPropertyOptional({ enum: ['everyone', 'host_cohosts', 'host_only'] })
  @IsOptional()
  @IsIn(['everyone', 'host_cohosts', 'host_only'])
  screenSharePolicy?: 'everyone' | 'host_cohosts' | 'host_only';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowScreenShareTakeover?: boolean;
}

export class HostMuteAllDto extends HostSecretDto {
  @ApiPropertyOptional({
    example: true,
    description:
      'When true (default), participants may unmute themselves after mute-all.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  allowParticipantsToUnmute?: boolean;
}

export class MeetPromoteCohostDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;
}

export class MeetKickParticipantDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({
    description: 'LiveKit identity when participantId is unknown.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  identity?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  ban?: boolean;
}

export class HostCohostDto extends HostSecretDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  participantId!: string;
}

export class HostKickParticipantDto extends HostSecretDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({
    description: 'LiveKit identity when participantId is unknown.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  identity?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  ban?: boolean;
}

export class HostMuteParticipantDto extends HostSecretDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  participantId?: string;

  @ApiPropertyOptional({
    description: 'LiveKit identity when participantId is unknown.',
  })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  identity?: string;

  @ApiPropertyOptional({ example: true, default: true })
  @IsOptional()
  @IsBoolean()
  lockUnmute?: boolean;
}

export class JoinByCodeDto {
  @ApiProperty({ example: 'abc-defg-hij' })
  @IsString()
  @MinLength(5)
  @MaxLength(20)
  code!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  passcode?: string;

  @ApiPropertyOptional({ enum: ['auto', 'switch', 'additional'] })
  @IsOptional()
  @IsString()
  mode?: 'auto' | 'switch' | 'additional';
}

export class PatchOrgMeetPolicyDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  meetEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowInstantMeetings?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowPublicGuestJoin?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowOpenLinksWithoutPasscode?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  defaultPasscodeEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  defaultWaitingRoomEnabled?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowGuestChat?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowGuestAttachments?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowCloudRecording?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowWhiteboard?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowLiveNotes?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(1)
  maxConcurrentLiveMeetings?: number | null;
}
