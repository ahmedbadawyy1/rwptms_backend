import { IsDateString, IsNumber, IsOptional, IsUUID } from 'class-validator';
import { Type } from 'class-transformer';

export class ReorderTaskDto {
  @IsUUID()
  columnId!: string;

  @IsNumber()
  @Type(() => Number)
  position!: number;

  /** Optimistic lock token from latest issue.updatedAt */
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
