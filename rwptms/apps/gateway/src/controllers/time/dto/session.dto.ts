import { IsOptional, IsString, MinLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CorrectSessionDto {
  @ApiPropertyOptional({ example: '2026-04-17T08:00:00.000Z' })
  @IsOptional()
  @IsString()
  checkedInAt?: string;

  @ApiPropertyOptional({ example: '2026-04-17T16:00:00.000Z' })
  @IsOptional()
  @IsString()
  checkedOutAt?: string;

  @ApiProperty({ example: 'Employee forgot to checkout before leaving office.' })
  @IsString()
  @MinLength(10)
  reason!: string;
}
