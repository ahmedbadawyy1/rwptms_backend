import {
  IsDateString,
  IsArray,
  IsBoolean,
  IsHexColor,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';

/** Allowed project status values when updating. */
export const PROJECT_STATUS_VALUES = [
  'active',
  'archived',
  'completed',
] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUS_VALUES)[number];

export class UpdateProjectDto {
  @ApiPropertyOptional({ example: 'Website Redesign v2', minLength: 2 })
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @ApiPropertyOptional({ example: 'Expanded scope with analytics revamp.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ enum: PROJECT_STATUS_VALUES, example: 'active' })
  @IsOptional()
  @IsString()
  @IsIn(PROJECT_STATUS_VALUES)
  status?: ProjectStatusValue;

  @ApiPropertyOptional({ example: '2026-04-20' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-07-15' })
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional({
    example: ['6b4d9f0c-7f1f-4a77-b2c8-7a2b4d08f6e3'],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  teamIds?: string[];

  @ApiPropertyOptional({ example: '#22c55e' })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({ example: 180 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;

  @ApiPropertyOptional({
    example: false,
    description: 'Soft archive flag (if supported by service logic).',
  })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}
