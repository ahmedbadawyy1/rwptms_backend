import { IsIn } from 'class-validator';

export const BREAK_TYPE_VALUES = [
  'short_break',
  'lunch_break',
  'other',
] as const;
export type BreakType = (typeof BREAK_TYPE_VALUES)[number];

export class StartBreakDto {
  @IsIn(BREAK_TYPE_VALUES)
  breakType!: BreakType;
}
