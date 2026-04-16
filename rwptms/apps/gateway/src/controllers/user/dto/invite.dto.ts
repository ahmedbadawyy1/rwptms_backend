import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsArray,
  IsEmail,
  IsOptional,
  IsString,
  IsUrl,
  ValidateNested,
} from 'class-validator';

export class InviteUserDto {
  @ApiProperty({ example: 'new.user@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({
    example: 'employee',
    description: 'Role to assign when the invite is accepted.',
  })
  @IsString()
  role!: string;

  @ApiPropertyOptional({ example: 'New' })
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional({ example: 'User' })
  @IsOptional()
  @IsString()
  lastName?: string;

  /** Profile / avatar image URL (optional). */
  @ApiPropertyOptional({
    example: 'https://cdn.example.com/avatars/u.png',
    description:
      'Optional avatar URL. Prefer using avatar upload after activation.',
  })
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  avatarUrl?: string;
}

export class InviteBulkItemDto {
  @ApiProperty({ example: 'new.user@acme.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({ example: 'employee' })
  @IsString()
  role!: string;

  @ApiPropertyOptional({ example: 'New' })
  @IsOptional()
  @IsString()
  firstName?: string;

  @ApiPropertyOptional({ example: 'User' })
  @IsOptional()
  @IsString()
  lastName?: string;

  /** Profile / avatar image URL (optional). */
  @ApiPropertyOptional({ example: 'https://cdn.example.com/avatars/u.png' })
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false })
  avatarUrl?: string;
}

export class InviteBulkDto {
  @ApiProperty({
    type: [InviteBulkItemDto],
    description: 'List of invite entries to create in one request.',
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InviteBulkItemDto)
  invites!: InviteBulkItemDto[];
}
