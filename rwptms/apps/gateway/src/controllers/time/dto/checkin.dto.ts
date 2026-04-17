import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class CheckinDto {
  /** IANA timezone for calendar `work_sessions.date` (e.g. `America/New_York`). */
  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ example: 30.0444 })
  @IsOptional()
  @IsNumber()
  lat?: number;

  @ApiPropertyOptional({ example: 31.2357 })
  @IsOptional()
  @IsNumber()
  lng?: number;

  @ApiPropertyOptional({ example: 15 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  accuracyM?: number;

  @ApiPropertyOptional({ example: 'flutter-agent 1.3.0 windows' })
  @IsOptional()
  @IsString()
  @MaxLength(120)
  deviceInfo?: string;

  @ApiPropertyOptional({
    example: false,
    description: 'Manager/admin override when location policy rejects check-in.',
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;

  @ApiPropertyOptional({
    example: 'Manager override approved due to GPS issue',
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  overrideReason?: string;
}
