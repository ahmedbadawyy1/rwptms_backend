import {
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateLeaveRequestDto {
  @IsString()
  startDate!: string;

  @IsString()
  endDate!: string;

  @IsString()
  @MaxLength(20)
  type!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  dailyFraction?: number;

  @IsOptional()
  @IsString()
  targetUserId?: string;
}

export class UpdateLeaveRequestDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  dailyFraction?: number;
}
