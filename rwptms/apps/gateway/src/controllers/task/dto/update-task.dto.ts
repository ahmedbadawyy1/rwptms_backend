import {
  IsArray,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { TaskPriority } from './create-task.dto';
import { ApiPropertyOptional } from '@nestjs/swagger';

export class UpdateTaskDto {
  @ApiPropertyOptional({ example: 'Refine OAuth callback validation' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title?: string;

  @ApiPropertyOptional({ example: 'Add tests for replay attacks and stale nonce.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v != null)
  @IsUUID()
  assigneeId?: string | null;

  @ApiPropertyOptional({ enum: ['critical', 'high', 'medium', 'low'], example: 'medium' })
  @IsOptional()
  @IsString()
  @IsIn(['critical', 'high', 'medium', 'low'])
  priority?: TaskPriority;

  @ApiPropertyOptional({ example: '2026-05-02' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ example: 8 })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;

  @ApiPropertyOptional({ example: ['backend', 'oauth', 'hardening'] })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  tags?: string[];

  /** Set to a task UUID to make this task a subtask of that task; set to null to make it top-level. */
  @ApiPropertyOptional({
    example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  parentTaskId?: string | null;

  @ApiPropertyOptional({
    enum: ['epic', 'story', 'task', 'bug', 'subtask'],
    example: 'story',
  })
  @IsOptional()
  @IsString()
  @IsIn(['epic', 'story', 'task', 'bug', 'subtask'])
  issueType?: string;

  /** Set null to clear epic link */
  @ApiPropertyOptional({
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsUUID()
  epicId?: string | null;

  /** JP-074 — set null to clear fix version */
  @ApiPropertyOptional({
    example: 'f2c6432b-3ff8-4f96-a8b7-5f8960d7e54f',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsUUID()
  versionId?: string | null;

  /** Set null to move issue back to product backlog */
  @ApiPropertyOptional({
    example: '9f97077b-f83d-4798-adde-cc2ba4e95a38',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v != null && v !== '')
  @IsUUID()
  sprintId?: string | null;

  @ApiPropertyOptional({ example: 3, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  storyPoints?: number | null;

  @ApiPropertyOptional({ example: '2026-05-01' })
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2026-05-01',
    description: 'Baseline (planned) start for Gantt planned-vs-actual',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  baselineStartDate?: string | null;

  @ApiPropertyOptional({
    example: '2026-05-15',
    description: 'Baseline (planned) due for Gantt planned-vs-actual',
    nullable: true,
  })
  @IsOptional()
  @IsString()
  baselineDueDate?: string | null;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
  })
  @IsOptional()
  customFields?: Record<string, unknown>;
}
