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

  @ApiPropertyOptional({
    example: [
      '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
      '01b2f87f-3a0f-4bc9-9ef7-7d9853f7d7f2',
    ],
    description:
      'Explicitly selected project member user ids from team preview/manual selection.',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  memberUserIds?: string[];

  @ApiPropertyOptional({
    example: ['01b2f87f-3a0f-4bc9-9ef7-7d9853f7d7f2'],
    description:
      'Users to exclude from future team->project auto sync for selected teams.',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  excludedMemberUserIds?: string[];

  @ApiPropertyOptional({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    description: 'Project manager user id.',
  })
  @IsOptional()
  @IsUUID('4')
  managerUserId?: string;

  @ApiPropertyOptional({
    example: '5f68dd24-1d07-430e-91b8-49f864793fce',
    description:
      'Project owner user id. Defaults to project creator on create.',
  })
  @IsOptional()
  @IsUUID('4')
  ownerUserId?: string;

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
