import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsNumber, IsOptional, IsString, IsUUID, Min } from 'class-validator';

const ISSUE_LINK_TYPES = ['blocks', 'is_blocked_by', 'relates_to', 'duplicates'] as const;

export class SearchIssuesDto {
  @ApiProperty()
  @IsUUID()
  projectId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  rwql?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  q?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  assigneeId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  versionId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(1)
  page?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(1)
  limit?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  orderBy?: string;
}

export class AssignIssueDto {
  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsString()
  assigneeId?: string | null;
}

export class AddWorklogDto {
  @ApiProperty({ description: 'Seconds spent' })
  @IsNumber()
  @Min(1)
  timeSpent!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional({ description: 'YYYY-MM-DD' })
  @IsOptional()
  @IsString()
  loggedDate?: string;

  @ApiPropertyOptional({ default: 'manual' })
  @IsOptional()
  @IsString()
  source?: string;
}

export class AddWatcherDto {
  @ApiPropertyOptional({ description: 'Default current user' })
  @IsOptional()
  @IsString()
  watchUserId?: string;
}

export class AddIssueLinkDto {
  @ApiProperty()
  @IsUUID()
  targetIssueId!: string;

  @ApiProperty({ enum: ISSUE_LINK_TYPES })
  @IsString()
  @IsIn(ISSUE_LINK_TYPES)
  linkType!: (typeof ISSUE_LINK_TYPES)[number];
}

