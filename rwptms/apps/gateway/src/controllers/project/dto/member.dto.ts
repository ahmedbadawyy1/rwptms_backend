import { IsIn, IsUUID } from 'class-validator';

export class AddMemberDto {
  @IsUUID()
  userId!: string;

  @IsIn(['owner', 'contributor', 'viewer'])
  role!: 'owner' | 'contributor' | 'viewer';
}
