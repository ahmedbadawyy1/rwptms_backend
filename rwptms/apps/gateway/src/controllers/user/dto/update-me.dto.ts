import { ApiPropertyOptional, ApiProperty } from '@nestjs/swagger';
import {
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  MinLength,
} from 'class-validator';

export class UpdateMeDto {
  @ApiPropertyOptional({
    example: 'jane.doe@acme.com',
    description: 'New email address (must be valid format).',
  })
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

  @ApiPropertyOptional({ example: 'Engineering' })
  @IsOptional()
  @IsString()
  department?: string;

  @ApiPropertyOptional({ example: 'Frontend Engineer' })
  @IsOptional()
  @IsString()
  jobTitle?: string;

  @ApiPropertyOptional({ example: '+201234567890' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: 'Africa/Cairo' })
  @IsOptional()
  @IsString()
  timezone?: string;

  /** Profile / avatar image URL (optional). */
  @ApiPropertyOptional({
    example: 'avatars/org_123/user_456.webp',
    description:
      'Avatar storage key/URL. Prefer using the avatar upload endpoint instead of setting this manually.',
  })
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  avatarUrl?: string;
}

export class ChangePasswordDto {
  @ApiProperty({ example: 'CurrentPassword123', minLength: 8 })
  @IsString()
  @MinLength(8)
  currentPassword!: string;

  @ApiProperty({ example: 'NewStrongPassword123', minLength: 8 })
  @IsString()
  @MinLength(8)
  newPassword!: string;
}
