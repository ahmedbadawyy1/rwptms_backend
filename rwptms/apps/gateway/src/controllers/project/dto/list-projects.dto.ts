import { IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '@rwptms/shared';

/**
 * Query DTO for GET /v1/projects.
 * Extends pagination with optional status and search so the ValidationPipe
 * allows these params (forbidNonWhitelisted would reject them otherwise).
 */
export class ListProjectsQueryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['active', 'archived'])
  status?: 'active' | 'archived';

  @IsOptional()
  @IsString()
  search?: string;
}
