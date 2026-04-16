import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class RefreshDto {
  @ApiProperty({
    example:
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.refresh_token_payload.signature',
    description:
      'Refresh token returned by login/refresh. Used to rotate tokens and issue a new access token.',
  })
  @IsString()
  refresh_token!: string;
}
