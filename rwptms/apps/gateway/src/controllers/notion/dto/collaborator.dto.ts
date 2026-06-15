import { IsEmail, IsIn, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NOTION_COLLABORATOR_PERMISSIONS } from './notion.enums';

export class InviteNotionCollaboratorDto {
  @ApiProperty({ example: 'colleague@company.com' })
  @IsEmail()
  email!: string;

  @ApiProperty({
    enum: NOTION_COLLABORATOR_PERMISSIONS,
    example: 'edit',
    description: 'view = read-only, comment = read + comments, edit = full block editing.',
  })
  @IsString()
  @IsIn(NOTION_COLLABORATOR_PERMISSIONS)
  permission!: string;
}

export class UpdateNotionCollaboratorDto {
  @ApiProperty({
    enum: NOTION_COLLABORATOR_PERMISSIONS,
    example: 'comment',
  })
  @IsString()
  @IsIn(NOTION_COLLABORATOR_PERMISSIONS)
  permission!: string;
}
