import {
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

/** Allowed project status values when updating. */
export const PROJECT_STATUS_VALUES = [
  'active',
  'archived',
  'completed',
] as const;
export type ProjectStatusValue = (typeof PROJECT_STATUS_VALUES)[number];

export class UpdateProjectDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @IsIn(PROJECT_STATUS_VALUES)
  status?: ProjectStatusValue;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  targetDate?: string;

  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  teamIds?: string[];

  @IsOptional()
  @IsHexColor()
  color?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;

  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}
