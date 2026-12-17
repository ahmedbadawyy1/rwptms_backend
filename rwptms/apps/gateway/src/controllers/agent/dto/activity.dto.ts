import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';

export const ACTIVITY_TYPE_VALUES = ['active', 'idle'] as const;
export type ActivityType = (typeof ACTIVITY_TYPE_VALUES)[number];

export class AgentRegisterDto {
  @ApiPropertyOptional({ example: 'DESKTOP-AB12CD' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  hostname?: string;

  @ApiPropertyOptional({ example: '1.3.0' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  agentVersion?: string;
}

export class ActivityRecordDto {
  @ApiProperty({ example: 'Google Chrome' })
  @IsString()
  appName!: string;

  @ApiPropertyOptional({ example: 'Sprint board - RWPTMS' })
  @IsOptional()
  @IsString()
  windowTitle?: string;

  /**
   * Optional hash linking this record to previous ones (agent-side integrity / chaining).
   * Backwards/forwards compatible: the server currently accepts but does not enforce it.
   */
  @ApiPropertyOptional({
    example: '5e5f6c22dc42ad3ef7f7d2a2f37a1542f2b1d7b4d1fca3f6bc5c6ae2f4e788aa',
  })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  chainHash?: string;

  @ApiProperty({ enum: ACTIVITY_TYPE_VALUES, example: 'active' })
  @IsIn(ACTIVITY_TYPE_VALUES)
  activityType!: ActivityType;

  @ApiProperty({ example: '2026-04-17T09:22:10.000Z' })
  @IsString()
  startedAt!: string;

  @ApiPropertyOptional({ example: '2026-04-17T09:22:40.000Z' })
  @IsOptional()
  @IsString()
  endedAt?: string;

  @ApiPropertyOptional({ example: 30 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  durationSecs?: number;

  @ApiPropertyOptional({ example: 1842 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  sequenceNumber?: number;

  @ApiPropertyOptional({ example: 'v1:rsa-sha256:base64signature' })
  @IsOptional()
  @IsString()
  signature?: string;

  /** Optional browser tab URL for this segment (e.g. from macOS AppleScript). */
  @ApiPropertyOptional({ example: 'https://app.rwptms.com/projects/board' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  activeTabUrl?: string;
}

export class ActivityBatchDto {
  @ApiProperty({ example: 'a1b2c3d4-1111-2222-3333-444455556666' })
  @IsUUID()
  workSessionId!: string;

  @ApiPropertyOptional({ example: '2026-04-17T09:22:45.000Z' })
  @IsOptional()
  @IsString()
  agentTimestamp?: string;

  @ApiProperty({ type: [ActivityRecordDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActivityRecordDto)
  records!: ActivityRecordDto[];
}

export class HeartbeatDto {
  @ApiPropertyOptional({ example: 'Google Chrome' })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  currentApp?: string;

  @ApiProperty({ enum: ACTIVITY_TYPE_VALUES, example: 'active' })
  @IsIn(ACTIVITY_TYPE_VALUES)
  activityType!: ActivityType;

  /** Ignored — server sets org from JWT. Kept optional for older clients. */
  @ApiPropertyOptional({ example: '00000000-0000-4000-8000-000000000001' })
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @ApiPropertyOptional({ example: 'a1b2c3d4-1111-2222-3333-444455556666' })
  @IsOptional()
  @IsUUID()
  workSessionId?: string;

  /** Optional current browser tab URL for live dashboards (Redis). */
  @ApiPropertyOptional({ example: 'https://app.rwptms.com/projects/board' })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  activeTabUrl?: string;
}
