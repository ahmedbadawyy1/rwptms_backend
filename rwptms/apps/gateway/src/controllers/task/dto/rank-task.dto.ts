import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, IsUUID, ValidateIf } from 'class-validator';

/** PATCH /v1/tasks/:id/rank — Jira-style rank + optional sprint move */
export class RankTaskDto {
  @IsNumber()
  @Type(() => Number)
  rank!: number;

  /** Omit or set `null` to clear sprint (backlog). */
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @IsUUID()
  sprintId?: string | null;

  /** Optimistic lock token from latest issue.updatedAt */
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
