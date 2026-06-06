import {
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateLeaveRequestDto {
  @ApiProperty({ example: '2026-04-20' })
  @IsString()
  startDate!: string;

  @ApiProperty({ example: '2026-04-21' })
  @IsString()
  endDate!: string;

  @ApiProperty({ example: 'vacation' })
  @IsString()
  @MaxLength(20)
  type!: string;

  @ApiPropertyOptional({ example: 'Family emergency' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  dailyFraction?: number;

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  targetUserId?: string;
}

export class UpdateLeaveRequestDto {
  @ApiPropertyOptional({ example: 'approved' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string;

  @ApiPropertyOptional({
    example: 'Approved — team coverage confirmed',
    description:
      'Manager/admin review note. Employee reason is set only on create and cannot be changed here.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  managerNote?: string;

  @ApiPropertyOptional({ example: 0.5 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  dailyFraction?: number;
}
