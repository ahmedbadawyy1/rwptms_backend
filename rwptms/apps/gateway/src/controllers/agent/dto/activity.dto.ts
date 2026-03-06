import { Type } from 'class-transformer';
import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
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
}

export class ActivityBatchDto {
  @IsUUID()
  workSessionId!: string;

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

  @IsString()
  orgId!: string;
}
