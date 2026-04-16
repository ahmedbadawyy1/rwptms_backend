import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID } from 'class-validator';

export class CreateTeamDto {
  @ApiProperty({ example: 'Backend Team' })
  @IsString()
  name!: string;

  @ApiPropertyOptional({ example: 'Owns backend services and reliability.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    example: '6b4d9f0c-7f1f-4a77-b2c8-7a2b4d08f6e3',
    description:
      'User id of the team manager. Defaults to the request user when omitted.',
  })
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @ApiPropertyOptional({
    example: '#0ea5e9',
    description: 'Optional color label (UI hint).',
  })
  @IsOptional()
  @IsString()
  color?: string;
}

export class UpdateTeamDto {
  @ApiPropertyOptional({ example: 'Platform Team' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ example: 'Owns platform and internal tooling.' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: '6b4d9f0c-7f1f-4a77-b2c8-7a2b4d08f6e3' })
  @IsOptional()
  @IsUUID()
  managerId?: string;

  @ApiPropertyOptional({ example: '#22c55e' })
  @IsOptional()
  @IsString()
  color?: string;
}

export class AddTeamMemberDto {
  @ApiProperty({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    description: 'User id to add to the team.',
  })
  @IsUUID()
  userId!: string;

  @ApiPropertyOptional({
    example: 'member',
    description: 'Optional team-specific role (if enabled by the service).',
  })
  @IsOptional()
  @IsString()
  role?: string;
}
