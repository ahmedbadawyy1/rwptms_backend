import { IsBoolean, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CreateWorkModePolicyDto {
  @ApiProperty({ example: 'Engineering Hybrid Policy' })
  @IsString()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ enum: ['office', 'remote', 'hybrid'], example: 'hybrid' })
  @IsIn(['office', 'remote', 'hybrid'])
  mode!: 'office' | 'remote' | 'hybrid';

  @ApiPropertyOptional({ example: 'user-uuid' })
  @IsOptional()
  @IsString()
  targetUserId?: string;

  @ApiPropertyOptional({ example: 'team-uuid' })
  @IsOptional()
  @IsString()
  teamId?: string;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  strictLocation?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  strictTracking?: boolean;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateWorkModePolicyDto extends CreateWorkModePolicyDto {}
