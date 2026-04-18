import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID } from 'class-validator';
import { PaginationDto } from '@rwptms/shared';

/**
 * Query for GET /v1/users — org directory with optional filters.
 * Use **teamId** to list members of a single team (roster).
 */
export class ListUsersQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    format: 'uuid',
    example: 'a1b2c3d4-e5f6-4789-8123-456789abcdef',
    description:
      'When set, returns only users who belong to this team (team members / roster). Omit to list all users in the organization (subject to other filters).',
  })
  @IsOptional()
  @IsUUID('4')
  teamId?: string;

  @ApiPropertyOptional({
    example: 'jane',
    description:
      'Case-insensitive search on email, first name, or last name.',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    example: 'manager',
    description: 'Filter by organization role (exact match).',
  })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({
    example: 'active',
    description: 'Filter by account status (exact match).',
  })
  @IsOptional()
  @IsString()
  status?: string;
}
