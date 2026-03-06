import { IsString, Length } from 'class-validator';

export class MfaVerifyDto {
  @IsString()
  @Length(6, 6)
  code!: string;
}

export class MfaChallengeDto {
  @IsString()
  mfa_token!: string;

  @IsString()
  @Length(6, 6)
  code!: string;
}

export class MfaSendOtpDto {
  @IsString()
  mfa_token!: string;
}
