import {
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateLocationPolicyDto {
  @IsString()
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  targetUserId?: string;

  @IsOptional()
  @IsString()
  teamId?: string;

  @IsNumber()
  allowedLocationLat!: number;

  @IsNumber()
  allowedLocationLng!: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  allowedRadiusKm?: number;

  @IsOptional()
  @IsBoolean()
  enforceOnCheckin?: boolean;

  @IsOptional()
  @IsBoolean()
  enforceOnCheckout?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateLocationPolicyDto extends CreateLocationPolicyDto {}
