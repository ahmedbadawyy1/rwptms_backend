import { IsDateString, IsNumber, IsOptional, IsUUID } from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ReorderTaskDto {
  @ApiProperty({
    description: 'Target column UUID. Same value = reorder in current column; different value = move between columns.',
    example: '348ae6d3-efcd-40aa-826a-25a718e4a2c4',
  })
  @IsUUID()
  columnId!: string;

  @ApiProperty({
    description: '0-based position index inside the target column.',
    example: 0,
  })
  @IsNumber()
  @Type(() => Number)
  position!: number;

  /** Optimistic lock token from latest issue.updatedAt */
  @ApiPropertyOptional({
    description: 'Optional optimistic-lock timestamp from latest issue.updatedAt.',
    example: '2026-04-15T20:45:10.000Z',
  })
  @IsOptional()
  @IsDateString()
  expectedUpdatedAt?: string;
}
