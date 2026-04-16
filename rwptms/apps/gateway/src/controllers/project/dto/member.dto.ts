import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';

export class AddMemberDto {
  @ApiProperty({
    example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
    description: 'User id to add to project.',
  })
  @IsUUID()
  userId!: string;

  @ApiProperty({
    enum: ['owner', 'contributor', 'viewer'],
    example: 'contributor',
  })
  @IsIn(['owner', 'contributor', 'viewer'])
  role!: 'owner' | 'contributor' | 'viewer';
}
