import { IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '@rwptms/shared';
import { ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Query DTO for GET /v1/projects.
 * Extends pagination with optional status and search so the ValidationPipe
 * allows these params (forbidNonWhitelisted would reject them otherwise).
 */
export class ListProjectsQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: ['active', 'archived'],
    example: 'active',
    description: 'Filter projects by status.',
  })
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';

  @ApiPropertyOptional({
    example: 'website',
    description: 'Text search across project name/description.',
  })
  @IsOptional()
  @IsString()
  search?: string;
}
