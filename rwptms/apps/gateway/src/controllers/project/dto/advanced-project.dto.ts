import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsDateString,
  IsIn,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CompleteSprintDto {
  @ApiPropertyOptional({ example: 34 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  velocity?: number;

  @ApiPropertyOptional({
    enum: ['backlog', 'next_sprint', 'keep'],
    example: 'next_sprint',
  })
  @IsOptional()
  @IsString()
  @IsIn(['backlog', 'next_sprint', 'keep'])
  incompleteIssueStrategy?: 'backlog' | 'next_sprint' | 'keep';

  @ApiPropertyOptional({
    example: '9f97077b-f83d-4798-adde-cc2ba4e95a38',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  nextSprintId?: string | null;
}

export class CreateSprintDto {
  @ApiProperty({ example: 'Sprint 12', minLength: 1 })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({ example: 'Ship notifications and alerting' })
  @IsOptional()
  @IsString()
  goal?: string;

  @ApiPropertyOptional({ example: '2026-05-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: '2026-05-15' })
  @IsOptional()
  @IsDateString()
  endDate?: string;

  @ApiPropertyOptional({ example: 40 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  capacity?: number;
}

export class UpdateBoardDto {
  @ApiPropertyOptional({ example: 'kanban' })
  @IsOptional()
  @IsString()
  type?: string;

  @ApiPropertyOptional({
    type: [Object],
    description: 'Array of board column configs.',
  })
  @IsOptional()
  @IsArray()
  columns?: Array<Record<string, unknown>>;

  @ApiPropertyOptional({ example: 'assignee', nullable: true })
  @IsOptional()
  @IsString()
  swimlaneType?: string | null;

  @ApiPropertyOptional({
    example: { todo: 10, in_progress: 5 },
    nullable: true,
  })
  @IsOptional()
  @IsObject()
  wipLimits?: Record<string, unknown> | null;
}

export class CreateVersionDto {
  @ApiProperty({ example: 'v1.4.0' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional({ example: 'Quarterly platform release.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '2026-06-30' })
  @IsOptional()
  @IsDateString()
  releaseDate?: string;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({ example: 'unreleased' })
  @IsOptional()
  @IsString()
  status?: string;
}

export class UpdateVersionDto {
  @ApiPropertyOptional({ example: 'v1.4.1' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional({ example: '2026-06-30' })
  @IsOptional()
  @IsDateString()
  releaseDate?: string | null;

  @ApiPropertyOptional({ example: '2026-04-01' })
  @IsOptional()
  @IsDateString()
  startDate?: string | null;

  @ApiPropertyOptional({ example: 'released' })
  @IsOptional()
  @IsString()
  status?: string;
}

export class CreateMilestoneDto {
  @ApiProperty({ example: 'Beta launch' })
  @IsString()
  @MinLength(1)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '2026-08-15' })
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional({ example: 'planned', enum: ['planned', 'at_risk', 'achieved', 'missed', 'cancelled'] })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  sortOrder?: number;
}

export class UpdateMilestoneDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  targetDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  sortOrder?: number;
}

export class CreateRiskDto {
  @ApiProperty({ example: 'Vendor API delay' })
  @IsString()
  @MinLength(1)
  title!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'medium', enum: ['low', 'medium', 'high', 'critical'] })
  @IsOptional()
  @IsString()
  probability?: string;

  @ApiPropertyOptional({ example: 'high', enum: ['low', 'medium', 'high', 'critical'] })
  @IsOptional()
  @IsString()
  impact?: string;

  @ApiPropertyOptional({ example: 'open', enum: ['open', 'mitigating', 'closed'] })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ownerUserId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mitigation?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  relatedIssueId?: string;
}

export class UpdateRiskDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(1)
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  probability?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  impact?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  ownerUserId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mitigation?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  relatedIssueId?: string | null;
}

