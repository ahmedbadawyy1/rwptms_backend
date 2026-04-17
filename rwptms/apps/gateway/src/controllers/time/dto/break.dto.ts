import { IsIn } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';

export const BREAK_TYPE_VALUES = [
  'short_break',
  'lunch_break',
  'other',
] as const;
export type BreakType = (typeof BREAK_TYPE_VALUES)[number];

export class StartBreakDto {
  @ApiProperty({ enum: BREAK_TYPE_VALUES, example: 'short_break' })
  @IsIn(BREAK_TYPE_VALUES)
  breakType!: BreakType;
}
