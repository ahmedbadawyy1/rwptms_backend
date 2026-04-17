import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

export type ProductivityTargetScope = 'org' | 'team' | 'user';

/**
 * Supports legacy fields (`expectedStoryPoints`, `targetUserId`, …) and the
 * portal shape (`metric`, `value`, `scope`, `effectiveFrom`).
 */
export class UpsertProductivityTargetDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiPropertyOptional({ enum: ['day', 'week'] })
  @IsOptional()
  @IsIn(['day', 'week'])
  period?: 'day' | 'week';

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  teamId?: string;

  /** Target user (legacy name). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  targetUserId?: string;

  /** Alias for `targetUserId` (frontend). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  userId?: string;

  @ApiPropertyOptional({ example: 12.5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  expectedStoryPoints?: number;

  @ApiPropertyOptional({ example: 4 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  expectedTasks?: number;

  @ApiPropertyOptional({ example: '2026-05-01' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  effectiveFrom?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  effectiveTo?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  /** When set with `value`, maps to expected tasks vs story points. */
  @ApiPropertyOptional({
    example: 'story_points',
    description:
      'If name includes "task" or equals tasks/expected_tasks, `value` maps to expectedTasks; otherwise to expectedStoryPoints.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  metric?: string;

  @ApiPropertyOptional({ example: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  value?: number;

  @ApiPropertyOptional({ enum: ['org', 'team', 'user'] })
  @IsOptional()
  @IsIn(['org', 'team', 'user'])
  scope?: ProductivityTargetScope;
}

export function buildUpsertTargetNatsPayload(
  body: UpsertProductivityTargetDto,
): Record<string, string | number | boolean | null | undefined> {
  const targetUser = body.targetUserId ?? body.userId;

  let expectedStoryPoints = body.expectedStoryPoints;
  let expectedTasks = body.expectedTasks;

  if (body.metric != null && body.value != null) {
    const m = body.metric.toLowerCase().trim();
    const isTasks =
      m.includes('task') ||
      m === 'tasks' ||
      m === 'expected_tasks';
    if (isTasks) {
      expectedTasks = Number(body.value);
    } else {
      expectedStoryPoints = Number(body.value);
    }
  }

  const base: Record<string, string | number | boolean | null | undefined> = {
    id: body.id,
    period: body.period,
    expectedStoryPoints,
    expectedTasks,
    effectiveFrom: body.effectiveFrom,
    effectiveTo: body.effectiveTo,
    isActive: body.isActive,
  };

  if (body.scope === 'org') {
    return {
      ...base,
      teamId: null,
      targetUserId: null,
    };
  }
  if (body.scope === 'team') {
    return {
      ...base,
      teamId: body.teamId ?? null,
      targetUserId: null,
    };
  }
  if (body.scope === 'user') {
    return {
      ...base,
      teamId: null,
      targetUserId: targetUser ?? null,
    };
  }

  return {
    ...base,
    teamId: body.teamId,
    targetUserId: targetUser,
  };
}
