import { ApiProperty } from '@nestjs/swagger';
import { IsArray, IsUUID } from 'class-validator';

export class TeamMembersPreviewRequestDto {
  @ApiProperty({
    example: ['6b4d9f0c-7f1f-4a77-b2c8-7a2b4d08f6e3'],
  })
  @IsArray()
  @IsUUID('4', { each: true })
  teamIds!: string[];
}

export class UpdateProjectOwnershipDto {
  @ApiProperty({
    example: '5f68dd24-1d07-430e-91b8-49f864793fce',
    description: 'Project owner user id.',
  })
  @IsUUID('4')
  ownerUserId!: string;

  @ApiProperty({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    description: 'Project manager user id.',
  })
  @IsUUID('4')
  managerUserId!: string;
}
