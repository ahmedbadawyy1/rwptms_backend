import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MinLength } from 'class-validator';

export class RevokeOtherSessionsDto {
  @ApiProperty({
    description:
      'Refresh token for the current browser/device session. Other sessions are revoked; this one stays active.',
    example:
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.refresh_payload.signature',
  })
  @IsString()
  @MinLength(20)
  refresh_token!: string;
}

export class AuthSessionDto {
  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  id!: string;

  @ApiPropertyOptional({ example: '192.168.1.10' })
  ipAddress!: string | null;

  @ApiPropertyOptional({
    example:
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0',
  })
  userAgent!: string | null;

  @ApiProperty({ example: '2026-06-06T12:00:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-06-13T12:00:00.000Z' })
  expiresAt!: string;

  @ApiProperty({
    description: 'True when id matches currentSessionId query param.',
  })
  isCurrent!: boolean;
}

export class RevokeOtherSessionsResultDto {
  @ApiProperty({
    example: 2,
    description: 'Number of other sessions revoked.',
  })
  revokedCount!: number;
}
