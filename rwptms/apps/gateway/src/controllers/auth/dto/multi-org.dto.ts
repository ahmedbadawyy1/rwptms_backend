import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MinLength } from 'class-validator';

export class LoginSelectOrgDto {
  @ApiProperty({ description: 'Short-lived token from org_selection_required response' })
  @IsString()
  login_session!: string;

  @ApiProperty({ description: 'Selected organization id' })
  @IsString()
  @MinLength(1)
  orgId!: string;
}

export class SwitchOrgDto {
  @ApiProperty({ description: 'Organization to switch to' })
  @IsString()
  @MinLength(1)
  orgId!: string;

  @ApiPropertyOptional({
    description: 'Current refresh token (revoked when switching org)',
  })
  @IsOptional()
  @IsString()
  refresh_token?: string;
}
