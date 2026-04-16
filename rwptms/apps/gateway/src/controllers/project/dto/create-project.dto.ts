import {
  IsDateString,
  IsArray,
  IsHexColor,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateProjectDto {
  @ApiProperty({
    example: 'Website Redesign',
    minLength: 2,
    description: 'Project name visible in boards and reports.',
  })
  @IsString()
  @MinLength(2)
  name!: string;

  @ApiPropertyOptional({
    example: 'Revamp marketing website and onboarding flow.',
  })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: '2026-04-20',
    description: 'Project start date (ISO date).',
  })
  @IsOptional()
  @IsDateString()
  startDate?: string;

  @ApiPropertyOptional({
    example: '2026-06-30',
    description: 'Target completion date (ISO date).',
  })
  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @ApiPropertyOptional({
    example: ['6b4d9f0c-7f1f-4a77-b2c8-7a2b4d08f6e3'],
    description: 'Optional initial teams assigned to the project.',
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  teamIds?: string[];

  @ApiPropertyOptional({
    example: '#3b82f6',
    description: 'Project accent color in hex format.',
  })
  @IsOptional()
  @IsHexColor()
  color?: string;

  @ApiPropertyOptional({
    example: 120,
    description: 'Estimated project effort in hours.',
  })
  @IsOptional()
  @IsNumber()
  @Type(() => Number)
  estimatedHours?: number;
}
