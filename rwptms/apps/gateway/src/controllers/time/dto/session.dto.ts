import { IsOptional, IsString, MinLength } from 'class-validator';

export class CorrectSessionDto {
  @IsOptional()
  @IsString()
  checkedInAt?: string;

  @IsOptional()
  @IsString()
  checkedOutAt?: string;

  @IsString()
  @MinLength(10)
  reason!: string;
}
