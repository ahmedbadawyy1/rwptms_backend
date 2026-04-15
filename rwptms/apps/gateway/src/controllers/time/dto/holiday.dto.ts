import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateHolidayDto {
  @IsString()
  date!: string;

  @IsString()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  region?: string;

  @IsOptional()
  @IsBoolean()
  isWorkingDay?: boolean;
}

export class UpdateHolidayDto extends CreateHolidayDto {}
