import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export const TASK_PRIORITY_VALUES = [
  'critical',
  'high',
  'medium',
  'low',
] as const;
export type TaskPriority = (typeof TASK_PRIORITY_VALUES)[number];

export class CreateTaskDto {
  @IsUUID()
  projectId!: string;

  /** Omit to use first non-done column (typically “To Do”). */
  @IsOptional()
  @IsUUID()
  columnId?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @IsOptional()
  @IsString()
  @IsIn(TASK_PRIORITY_VALUES)
  priority?: TaskPriority;

  @IsOptional()
  @IsString()
  dueDate?: string;

  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @IsOptional()
  @IsUUID()
  parentTaskId?: string;

  /** JP-074 — fix version / release */
  @IsOptional()
  @IsUUID()
  versionId?: string;

  /** Optional sprint; null/omit = product backlog */
  @IsOptional()
  @IsUUID()
  sprintId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  storyPoints?: number;
}
