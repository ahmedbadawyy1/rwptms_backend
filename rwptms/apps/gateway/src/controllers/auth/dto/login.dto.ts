import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsObject,
  IsOptional,
  IsString,
  MinLength,
} from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'admin@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'StrongPassword123', minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiPropertyOptional({
    example: '550e8400-e29b-41d4-a716-446655440000',
    description:
      'Organization to sign in to when the user has multiple memberships. ' +
      'Returned in org_selection_required.memberships[].orgId.',
  })
  @IsOptional()
  @IsString()
  orgId?: string;

  @ApiPropertyOptional({
    example: 'acme-inc',
    description:
      'Workspace slug — when provided, login is scoped to the matching organization. ' +
      'Useful for multi-tenant UIs where the slug comes from the subdomain (e.g. acme-inc.taskio.digital). ' +
      'The server validates that the user belongs to this org.',
  })
  @IsOptional()
  @IsString()
  workspaceSlug?: string;

  @ApiPropertyOptional({
    example: { platform: 'web', deviceId: 'chrome-123', appVersion: '3.0.0' },
    description:
      'Optional device/client metadata used for audit logging and security signals.',
  })
  @IsOptional()
  @IsObject()
  device_info?: Record<string, unknown>;
}
