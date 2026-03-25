import { IsIn, IsOptional, IsString } from 'class-validator';

export const TASK_STATUS_VALUES = [
  'todo',
  'in_progress',
  'review',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUS_VALUES)[number];

export class ChangeStatusDto {
  @IsString()
  @IsIn(TASK_STATUS_VALUES)
  status!: TaskStatus;

  @IsOptional()
  @IsString()
  comment?: string;
}
