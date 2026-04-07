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

export class ActivityRecordDto {
  @IsString()
  appName!: string;

  @IsOptional()
  @IsString()
  windowTitle?: string;

  /**
   * Optional hash linking this record to previous ones (agent-side integrity / chaining).
   * Backwards/forwards compatible: the server currently accepts but does not enforce it.
   */
  @IsOptional()
  @IsString()
  @MaxLength(128)
  chainHash?: string;

  @IsIn(ACTIVITY_TYPE_VALUES)
  activityType!: ActivityType;

  @IsString()
  startedAt!: string;

  @IsOptional()
  @IsString()
  endedAt?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  durationSecs?: number;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  sequenceNumber?: number;

  @IsOptional()
  @IsString()
  signature?: string;

  /** Optional browser tab URL for this segment (e.g. from macOS AppleScript). */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  activeTabUrl?: string;
}

export class ActivityBatchDto {
  @IsUUID()
  workSessionId!: string;

  @IsOptional()
  @IsString()
  agentTimestamp?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ActivityRecordDto)
  records!: ActivityRecordDto[];
}

export class HeartbeatDto {
  @IsString()
  currentApp!: string;

  @IsIn(ACTIVITY_TYPE_VALUES)
  activityType!: ActivityType;

  /** Ignored — server sets org from JWT. Kept optional for older clients. */
  @IsOptional()
  @IsUUID()
  orgId?: string;

  @IsOptional()
  @IsUUID()
  workSessionId?: string;

  /** Optional current browser tab URL for live dashboards (Redis). */
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  activeTabUrl?: string;
}
