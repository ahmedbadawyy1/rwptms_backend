import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsUUID, Matches } from 'class-validator';

/** YYYY-MM-DD query range shared by planned-vs-actual, utilization, billable reports. */
export class TimeReportRangeQueryDto {
  @ApiPropertyOptional({ description: 'Scope to one project; omit for org-wide (planned-vs-actual).' })
  @IsOptional()
  @IsUUID()
  projectId?: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'from must be YYYY-MM-DD',
  })
  from!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'to must be YYYY-MM-DD',
  })
  to!: string;

  @ApiPropertyOptional({ description: 'Filter to one workspace member (managers).' })
  @IsOptional()
  @IsUUID()
  userId?: string;
}