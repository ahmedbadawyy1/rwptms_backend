import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MinLength } from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({
    example: 'admin@acme.com',
    description:
      'If an account exists for this email, a password reset link will be sent. Response is always success to avoid user enumeration.',
  })
  @IsEmail()
  email!: string;
}

export class ResetPasswordDto {
  @ApiProperty({
    example:
      'reset_8b7616b8b9c24a83b252d56e8b7d15f4e5e5a5f0',
    description: 'Password reset token from the reset link.',
  })
  @IsString()
  token!: string;

  @ApiProperty({ example: 'NewStrongPassword123', minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;
}
