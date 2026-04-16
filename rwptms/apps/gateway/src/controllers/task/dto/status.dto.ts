import { IsIn, IsOptional, IsString } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export const TASK_STATUS_VALUES = [
  'todo',
  'in_progress',
  'review',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUS_VALUES)[number];

export class ChangeStatusDto {
  @ApiProperty({ enum: TASK_STATUS_VALUES, example: 'in_progress' })
  @IsString()
  @IsIn(TASK_STATUS_VALUES)
  status!: TaskStatus;

  @ApiPropertyOptional({
    example: 'done',
    description: 'Optional resolution code used when closing/cancelling issue.',
  })
  @IsOptional()
  @IsString()
  resolution?: string;

  @ApiPropertyOptional({ example: 'Moving to QA after unit test pass.' })
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional({ example: 'Transition triggered by automation rule #14.' })
  @IsOptional()
  @IsString()
  transitionNote?: string;
}
