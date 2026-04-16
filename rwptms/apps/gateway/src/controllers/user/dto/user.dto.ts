import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, IsUrl, IsUUID } from 'class-validator';

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'user@acme.com' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({ example: 'Jane' })
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional({ example: 'Doe' })
  @IsOptional()
  @IsString()
  lastName?: string;

  @ApiPropertyOptional({
    example: 'manager',
    description: 'Role within the organization.',
  })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @IsString()
  timezone?: string;

  /** Profile / avatar image URL (optional). */
  @ApiPropertyOptional({
    example: 'avatars/org_123/user_456.webp',
    description:
      'Avatar storage key/URL. Prefer using the avatar upload endpoints.',
  })
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  avatarUrl?: string;
}

export class ListUsersQueryDto {
  @ApiPropertyOptional({ example: '1', description: 'Page number (>= 1).' })
  @IsOptional()
  @IsString()
  page?: string;

  @ApiPropertyOptional({
    example: '25',
    description: 'Page size (1..100).',
  })
  @IsOptional()
  @IsString()
  limit?: string;

  @ApiPropertyOptional({
    example: 'doe',
    description: 'Search by email, firstName, lastName (service-dependent).',
  })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ example: 'employee' })
  @IsOptional()
  @IsString()
  role?: string;

  @ApiPropertyOptional({ example: 'active' })
  @IsOptional()
  @IsString()
  status?: string;
}
