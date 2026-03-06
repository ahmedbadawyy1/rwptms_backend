import { IsNumber, IsUUID } from 'class-validator';
import { Type } from 'class-transformer';

export class ReorderTaskDto {
  @IsUUID()
  columnId!: string;

  @IsNumber()
  @Type(() => Number)
  position!: number;
}
