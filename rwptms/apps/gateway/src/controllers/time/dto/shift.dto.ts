import {
  IsBoolean,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateShiftDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(5)
  startTime!: string;

  @IsString()
  @MaxLength(5)
  endTime!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  expectedHours?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  gracePeriodMins?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateShiftDto extends CreateShiftDto {}

export class CreateShiftAssignmentDto {
  @IsString()
  shiftId!: string;

  @IsOptional()
  @IsString()
  targetUserId?: string;

  @IsOptional()
  @IsString()
  teamId?: string;

  @IsOptional()
  @IsString()
  startDate?: string;

  @IsOptional()
  @IsString()
  endDate?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
