import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  Min,
  IsIn,
} from 'class-validator';

export class UpdateTimesheetEntryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  seconds?: number;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  note?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  billable?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  issueId?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  projectId?: string | null;

  @ApiPropertyOptional({ example: '2026-07-21' })
  @IsOptional()
  @IsString()
  workDate?: string;
}

export class TimesheetReviewDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  managerNote?: string | null;
}

export class TimesheetReopenDto {
  @ApiProperty({ description: 'Required reason for audit' })
  @IsString()
  reason!: string;
}

export class UpdateTimesheetPolicyDto {
  @ApiPropertyOptional({ minimum: 1, maximum: 7 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(7)
  dueWeekday?: number;

  @ApiPropertyOptional({ minimum: 0, maximum: 23 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(23)
  reminderHourLocal?: number;

  @ApiPropertyOptional({ enum: [0, 1, 5, 15] })
  @IsOptional()
  @IsIn([0, 1, 5, 15])
  roundingMinutes?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requireCommentOnManual?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  allowReopen?: boolean;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsInt()
  @Min(0)
  overtimeThresholdSeconds?: number | null;
}

export class UpsertRateCardDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ nullable: true, description: 'null = org default' })
  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @ApiPropertyOptional({ example: 'USD' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty()
  @IsInt()
  @Min(0)
  hourlyRateCents!: number;

  @ApiProperty({ example: '2026-01-01' })
  @IsString()
  effectiveFrom!: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  effectiveTo?: string | null;
}
