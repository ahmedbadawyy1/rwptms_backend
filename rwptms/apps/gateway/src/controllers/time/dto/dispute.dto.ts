import { IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateAttendanceDisputeDto {
  @ApiProperty({ example: '2026-04-17' })
  @IsString()
  date!: string;

  @ApiProperty({ example: 'late_checkin' })
  @IsString()
  @MaxLength(60)
  category!: string;

  @ApiProperty({ example: 'I was delayed by a road closure.' })
  @IsString()
  @MaxLength(1500)
  reason!: string;

  @ApiPropertyOptional({ example: 'work-session-uuid' })
  @IsOptional()
  @IsString()
  workSessionId?: string;
}

export class ReviewAttendanceDisputeDto {
  @ApiProperty({ example: 'approved' })
  @IsString()
  status!: string;

  @ApiPropertyOptional({ example: 'Evidence reviewed and accepted.' })
  @IsOptional()
  @IsString()
  @MaxLength(1500)
  managerNote?: string;
}
