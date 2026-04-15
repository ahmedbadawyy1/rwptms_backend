import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class ReconcileOfflineSessionDto {
  @IsOptional()
  @IsString()
  workSessionId?: string;

  @IsOptional()
  @IsString()
  syncStartedAt?: string;

  @IsOptional()
  @IsString()
  syncEndedAt?: string;

  @IsOptional()
  @IsInt()
  recordsCount?: number;

  @IsOptional()
  @IsInt()
  clientClockDriftMs?: number;

  @IsOptional()
  @IsBoolean()
  forceApply?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  @IsOptional()
  @IsArray()
  events?: Array<Record<string, unknown>>;
}
