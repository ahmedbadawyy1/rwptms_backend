import { Type } from 'class-transformer';
import { IsArray, IsEmail, IsOptional, IsString, ValidateNested } from 'class-validator';

export class InviteUserDto {
  @IsEmail()
  email!: string;

  @IsString()
  role!: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;
}

export class InviteBulkItemDto {
  @IsEmail()
  email!: string;

  @IsString()
  role!: string;

  @IsOptional()
  @IsString()
  firstName?: string;

  @IsOptional()
  @IsString()
  lastName?: string;
}

export class InviteBulkDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => InviteBulkItemDto)
  invites!: InviteBulkItemDto[];
}
