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
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const TASK_PRIORITY_VALUES = [
  'critical',
  'high',
  'medium',
  'low',
] as const;
export type TaskPriority = (typeof TASK_PRIORITY_VALUES)[number];

export class CreateTaskDto {
  @ApiProperty({ example: '6f8c1f27-f2f0-4a74-a3f3-9d5053984e9f' })
  @IsUUID()
  projectId!: string;

  /** Omit to use first non-done column (typically “To Do”). */
  @ApiPropertyOptional({
    example: '348ae6d3-efcd-40aa-826a-25a718e4a2c4',
    description: 'Target board column. Defaults to first non-done column.',
  })
  @IsOptional()
  @IsUUID()
  columnId?: string;

  @ApiProperty({ example: 'Implement OAuth callback validation', maxLength: 500 })
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @ApiPropertyOptional({
    example: 'Ensure state/nonce are validated and persisted in audit log.',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  @IsOptional()
  @IsUUID()
  assigneeId?: string;

  @ApiPropertyOptional({
    enum: TASK_PRIORITY_VALUES,
    example: 'high',
  })
  @IsOptional()
  @IsString()
  @IsIn(TASK_PRIORITY_VALUES)
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2026-05-01' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ example: 6 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;

  @ApiPropertyOptional({ example: ['backend', 'security'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    description: 'Set when creating a sub-task.',
  })
  @IsOptional()
  @IsUUID()
  parentTaskId?: string;

  @ApiPropertyOptional({
    enum: ['epic', 'story', 'task', 'bug', 'subtask'],
    example: 'task',
  })
  @IsOptional()
  @IsString()
  @IsIn(['epic', 'story', 'task', 'bug', 'subtask'])
  issueType?: string;

  @ApiPropertyOptional({
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    description: 'Parent epic in the same project.',
  })
  @IsOptional()
  @IsUUID()
  epicId?: string;

  /** JP-074 — fix version / release */
  @ApiPropertyOptional({ example: 'f2c6432b-3ff8-4f96-a8b7-5f8960d7e54f' })
  @IsOptional()
  @IsUUID()
  versionId?: string;

  /** Optional sprint; null/omit = product backlog */
  @ApiPropertyOptional({ example: '9f97077b-f83d-4798-adde-cc2ba4e95a38' })
  @IsOptional()
  @IsUUID()
  sprintId?: string;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  storyPoints?: number;

  @ApiPropertyOptional({ example: '2026-05-01', description: 'Planned start date' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: 'Custom field values keyed by fieldKey',
  })
  @IsOptional()
  customFields?: Record<string, unknown>;
}
