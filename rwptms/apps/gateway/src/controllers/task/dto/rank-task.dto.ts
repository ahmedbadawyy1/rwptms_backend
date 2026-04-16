import { Type } from 'class-transformer';
import { IsDateString, IsNumber, IsOptional, IsUUID, ValidateIf } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** PATCH /v1/tasks/:id/rank — Jira-style rank + optional sprint move */
export class RankTaskDto {
  @ApiProperty({
    example: 1024,
    description: 'Sortable rank value used by backlog/sprint ordering.',
  })
  @IsNumber()
  @Type(() => Number)
  rank!: number;

  /** Omit or set `null` to clear sprint (backlog). */
  @ApiPropertyOptional({
    example: '9f97077b-f83d-4798-adde-cc2ba4e95a38',
    nullable: true,
  })
  @IsOptional()
  @ValidateIf((_, v) => v !== undefined && v !== null && v !== '')
  @IsUUID()
  sprintId?: string | null;

  /** Optimistic lock token from latest issue.updatedAt */
  @ApiPropertyOptional({
    example: '2026-04-15T20:45:10.000Z',
    description: 'Optimistic lock timestamp from the latest issue state.',
  })
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
