import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const TIME_HHMM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateShiftDto {
  @ApiProperty({ example: 'Morning Shift' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ example: '09:00', description: 'Local start time, HH:mm' })
  @IsString()
  @MaxLength(5)
  @Matches(TIME_HHMM_REGEX, {
    message: 'startTime must be in HH:mm 24-hour format',
  })
  startTime!: string;

  @ApiProperty({ example: '17:00', description: 'Local end time, HH:mm' })
  @IsString()
  @MaxLength(5)
  @Matches(TIME_HHMM_REGEX, {
    message: 'endTime must be in HH:mm 24-hour format',
  })
  endTime!: string;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @ApiPropertyOptional({ example: 8 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  expectedHours?: number;

  @ApiPropertyOptional({ example: 10 })
  @IsOptional()
  @IsInt()
  @Min(0)
  gracePeriodMins?: number;

  @ApiPropertyOptional({
    example: [1, 2, 3, 4, 5],
    description:
      'Working days of the week. 0=Sunday ... 6=Saturday. Defaults to Mon-Fri.',
    isArray: true,
    type: Number,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  workdays?: number[];

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateShiftDto extends CreateShiftDto {}

export class SetDefaultShiftDto {
  @ApiProperty({
    example: 'shift-uuid',
    description:
      'Existing shift to promote as the org-wide default for users without a specific shift assignment.',
  })
  @IsString()
  shiftId!: string;
}

export class CreateShiftAssignmentDto {
  @ApiProperty({ example: 'shift-uuid' })
  @IsString()
  shiftId!: string;

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  targetUserId?: string;

  @ApiPropertyOptional({ example: 'team-uuid' })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({ example: '2026-04-17' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-05-17' })
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
