import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CheckinDto {
  /** IANA timezone for calendar `work_sessions.date` (e.g. `America/New_York`). */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;
}
