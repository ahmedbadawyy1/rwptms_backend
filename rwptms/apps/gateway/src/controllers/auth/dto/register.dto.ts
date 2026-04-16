import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @ApiProperty({
    example: 'Acme Inc',
    description:
      'Organization/workspace name. Used to create the initial organization profile.',
  })
  @IsString()
  orgName!: string;

  @ApiProperty({
    example: 'admin@acme.com',
    description:
      'Admin email address (must be unique globally across the platform).',
  })
  @IsEmail()
  email!: string;

  @ApiProperty({
    example: 'StrongPassword123',
    minLength: 8,
    description:
      'Password (min 8 characters). Will be hashed and stored in auth service.',
  })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ example: 'Jane' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  lastName!: string;

  @ApiPropertyOptional({
    example: 'Africa/Cairo',
    description:
      'IANA timezone for the organization and user. Defaults to UTC when omitted.',
  })
  @IsOptional()
  @IsString()
  timezone?: string;
}
