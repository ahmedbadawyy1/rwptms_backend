import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class ReconcileOfflineSessionDto {
  @ApiPropertyOptional({ example: 'work-session-uuid' })
  @IsOptional()
  @IsString()
  workSessionId?: string;

  @ApiPropertyOptional({ example: '2026-04-17T09:00:00.000Z' })
  @IsOptional()
  @IsString()
  syncStartedAt?: string;

  @ApiPropertyOptional({ example: '2026-04-17T09:05:00.000Z' })
  @IsOptional()
  @IsString()
  syncEndedAt?: string;

  @ApiPropertyOptional({ example: 120 })
  @IsOptional()
  @IsInt()
  recordsCount?: number;

  @ApiPropertyOptional({ example: 2500 })
  @IsOptional()
  @IsInt()
  clientClockDriftMs?: number;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  forceApply?: boolean;

  @ApiPropertyOptional({ example: 'Manual reconcile after app reconnect' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;

  @ApiPropertyOptional({
    example: [{ type: 'activity', startedAt: '2026-04-17T08:59:30.000Z' }],
  })
  @IsOptional()
  @IsArray()
  events?: Array<Record<string, unknown>>;
}
