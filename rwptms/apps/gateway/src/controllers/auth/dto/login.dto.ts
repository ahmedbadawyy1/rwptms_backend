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
    example: { platform: 'web', deviceId: 'chrome-123', appVersion: '3.0.0' },
    description:
      'Optional device/client metadata used for audit logging and security signals.',
  })
  @IsOptional()
  @IsObject()
  device_info?: Record<string, unknown>;
}
