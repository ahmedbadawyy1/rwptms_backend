import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ApiErrorEnvelopeDto,
  ApiSuccessEnvelopeDto,
} from '../../../common/dto/api-envelope.dto';

export class TokenPairDto {
  @ApiProperty({
    example:
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.access_payload.signature',
  })
  access_token!: string;

  @ApiProperty({
    example:
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.refresh_payload.signature',
  })
  refresh_token!: string;

  @ApiProperty({
    example: 900,
    description: 'Access token lifetime in seconds.',
  })
  expiresIn!: number;
}

export class RegisterSuccessDataDto {
  @ApiProperty({
    example: '9e1d7c18-5f53-4f3e-a60d-b8d0532af0ab',
    description: 'Newly created user id (UUID v4).',
  })
  userId!: string;

  @ApiProperty({ example: 'admin@acme.com' })
  email!: string;

  @ApiProperty({
    example: 'active',
    description: 'Auth user status in auth service.',
  })
  status!: string;

  @ApiPropertyOptional({
    example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a',
    description: 'Newly created organization id. Present when orgName was supplied.',
  })
  orgId?: string;

  @ApiPropertyOptional({
    example: 'acme-inc',
    description: 'URL-safe org slug, derived from orgName. Use for subdomain routing.',
  })
  slug?: string;

  @ApiPropertyOptional({
    example: 'https://acme-inc.taskio.digital',
    description:
      'Full workspace URL for the new org. Frontend should redirect here after registration.',
  })
  workspaceUrl?: string;

  @ApiPropertyOptional({
    description:
      'When org creation succeeds, registration immediately returns tokens for the new session.',
  })
  access_token?: string;

  @ApiPropertyOptional()
  refresh_token?: string;

  @ApiPropertyOptional({ example: 900 })
  expiresIn?: number;
}

export class RegisterSuccessResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: RegisterSuccessDataDto })
  data!: RegisterSuccessDataDto;
}

export class LoginSuccessDataDto extends TokenPairDto {}

export class LoginMfaRequiredDataDto {
  @ApiProperty({
    example: 'mfa_required',
    description:
      'Indicates the account has MFA enabled and requires a second step.',
  })
  status!: 'mfa_required';

  @ApiProperty({
    example:
      'mfa_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
    description:
      'Temporary MFA token used with /v1/auth/mfa/challenge or /v1/auth/mfa/send-otp.',
  })
  mfa_token!: string;
}

export class LogoutSuccessDataDto {
  @ApiProperty({ example: true })
  success!: true;
}

export class GenericOkResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: LogoutSuccessDataDto })
  data!: LogoutSuccessDataDto;
}

export class MfaSetupDataDto {
  @ApiProperty({
    example:
      'base64(iv+tag+ciphertext)',
    description:
      'Encrypted shared secret stored server-side; returned for debugging/advanced clients.',
  })
  encryptedSecret!: string;

  @ApiProperty({
    example: 'otpauth://totp/RWPTMS:admin%40acme.com?secret=...&issuer=RWPTMS',
  })
  otpauthUri!: string;

  @ApiProperty({
    example: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA...',
    description: 'QR code PNG (data URL) for the otpauth URI.',
  })
  qrCodeBase64!: string;

  @ApiProperty({
    example: ['ABCD1234', 'EFGH5678'],
    description:
      'One-time backup codes. Store securely; they are not shown again.',
  })
  backupCodes!: string[];
}

export class MfaSetupResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: MfaSetupDataDto })
  data!: MfaSetupDataDto;
}

export class TokenPairResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: TokenPairDto })
  data!: TokenPairDto;
}

export class InviteAcceptDataDto {
  @ApiProperty({ example: true })
  valid!: boolean;

  @ApiProperty({ example: 'b8a2a1d4-2c7c-4b0d-9a63-58c4d1b9ce5a' })
  orgId!: string;

  @ApiProperty({ example: 'new.user@acme.com' })
  email!: string;

  @ApiProperty({ example: 'employee' })
  role!: string;
}

export class InviteAcceptResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: InviteAcceptDataDto })
  data!: InviteAcceptDataDto;
}

export class ApiErrorResponseDto extends ApiErrorEnvelopeDto {}

