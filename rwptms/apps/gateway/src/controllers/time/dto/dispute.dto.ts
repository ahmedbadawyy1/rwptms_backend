import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateAttendanceDisputeDto {
  @IsString()
  date!: string;

  @IsString()
  @MaxLength(60)
  category!: string;

  @IsString()
  @MaxLength(1500)
  reason!: string;

  @IsOptional()
  @IsString()
  workSessionId?: string;
}

export class ReviewAttendanceDisputeDto {
  @IsString()
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1500)
  managerNote?: string;
}
