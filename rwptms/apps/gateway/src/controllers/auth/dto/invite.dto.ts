import { ApiProperty } from '@nestjs/swagger';
import { IsString, MinLength } from 'class-validator';

export class AcceptInviteDto {
  @ApiProperty({
    example:
      'inv_eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.signature',
    description:
      'Invitation token received in the invitation email/link (one-time, expires).',
  })
  @IsString()
  token!: string;

  @ApiProperty({ example: 'StrongPassword123', minLength: 8 })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({ example: 'Jane' })
  @IsString()
  firstName!: string;

  @ApiProperty({ example: 'Doe' })
  @IsString()
  lastName!: string;
}
