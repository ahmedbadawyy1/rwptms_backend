import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class UpdatePolicyDto {
  @IsOptional()
  @IsBoolean()
  screenshotsEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  @Type(() => Number)
  intervalMins?: number;

  @IsOptional()
  @IsInt()
  @Min(7)
  @Max(365)
  @Type(() => Number)
  retentionDays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  @Type(() => Number)
  idleThresholdMins?: number;

  @IsOptional()
  @IsBoolean()
  trackWindowTitles?: boolean;

  @IsOptional()
  @IsBoolean()
  employeesCanViewOwn?: boolean;
}
