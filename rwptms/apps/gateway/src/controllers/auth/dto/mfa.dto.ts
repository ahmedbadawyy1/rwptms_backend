import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length } from 'class-validator';

export class MfaVerifyDto {
  @ApiProperty({
    example: '123456',
    minLength: 6,
    maxLength: 6,
    description: '6-digit TOTP code from authenticator app.',
  })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class MfaChallengeDto {
  @ApiProperty({
    example:
      'mfa_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
    description:
      'Temporary MFA challenge token returned by login when MFA is enabled.',
  })
  @IsString()
  mfa_token!: string;

  @ApiProperty({
    example: '123456',
    minLength: 6,
    maxLength: 6,
    description:
      '6-digit code (either authenticator TOTP or the emailed OTP if configured).',
  })
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class MfaSendOtpDto {
  @ApiProperty({
    example:
      'mfa_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
    description:
      'Temporary MFA token returned by login (status: mfa_required).',
  })
  @IsString()
  mfa_token!: string;
}
