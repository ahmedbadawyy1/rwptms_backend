import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateWorkModePolicyDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsIn(['office', 'remote', 'hybrid'])
  mode!: 'office' | 'remote' | 'hybrid';

  @IsOptional()
  @IsString()
  targetUserId?: string;

  @IsOptional()
  @IsString()
  teamId?: string;

  @IsOptional()
  @IsBoolean()
  strictLocation?: boolean;

  @IsOptional()
  @IsBoolean()
  strictTracking?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateWorkModePolicyDto extends CreateWorkModePolicyDto {}
