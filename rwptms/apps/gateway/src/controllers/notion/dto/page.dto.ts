import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NOTION_PAGE_KINDS } from './notion.enums';

export class ListNotionPagesQueryDto {
  @ApiPropertyOptional({
    example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
    description: 'Filter by parent page. Use the literal `null` for workspace root.',
  })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional({
    enum: NOTION_PAGE_KINDS,
    example: 'todo_list',
  })
  @IsOptional()
  @IsIn(NOTION_PAGE_KINDS)
  kind?: string;

  @ApiPropertyOptional({
    example: 'false',
    description: 'Filter archived pages (`true` | `false`).',
  })
  @IsOptional()
  @IsString()
  archived?: string;
}

export class CreateNotionPageDto {
  @ApiProperty({ example: 'Weekly Tasks', maxLength: 255 })
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title!: string;

  @ApiProperty({
    enum: NOTION_PAGE_KINDS,
    example: 'todo_list',
    description:
      'Page type: folder (sidebar container), page, todo_list, note, or doc.',
  })
  @IsIn(NOTION_PAGE_KINDS)
  pageKind!: string;

  @ApiPropertyOptional({
    example: 'f8fb87e8-8b12-43e6-8e76-0f4f8fa675bf',
    nullable: true,
    description: 'Parent page id. Omit or null for workspace root.',
  })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ example: '✅', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string | null;

  @ApiPropertyOptional({
    example: { docType: 'sop' },
    description:
      'For `doc`: `{ docType: "meeting_minutes" | "sop" | "documentation" }`. ' +
      'For `todo_list`: kanban config is auto-created if omitted.',
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  @Type(() => Number)
  sortOrder?: number;
}

export class UpdateNotionPageDto {
  @ApiPropertyOptional({ example: 'Sprint 24 — Engineering' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;

  @ApiPropertyOptional({ example: '📋', nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(32)
  icon?: string | null;

  @ApiPropertyOptional({
    example: 'f8fb87e8-8b12-43e6-8e76-0f4f8fa675bf',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({ example: 2 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({ enum: NOTION_PAGE_KINDS })
  @IsOptional()
  @IsIn(NOTION_PAGE_KINDS)
  pageKind?: string;

  @ApiPropertyOptional({
    example: {
      view: 'board',
      kanban: {
        columns: [
          { id: 'todo', title: 'To Do', color: 'gray' },
          { id: 'in_progress', title: 'In Progress', color: 'blue' },
          { id: 'done', title: 'Done', color: 'green' },
        ],
        defaultColumnId: 'todo',
      },
    },
  })
  @IsOptional()
  @IsObject()
  metadata?: Record<string, unknown>;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isArchived?: boolean;
}

export class NotionPageReorderItemDto {
  @ApiProperty({ example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({
    example: 'f8fb87e8-8b12-43e6-8e76-0f4f8fa675bf',
    nullable: true,
  })
  @IsOptional()
  @IsUUID()
  parentId?: string | null;

  @ApiProperty({ example: 1 })
  @IsInt()
  sortOrder!: number;
}

export class ReorderNotionPagesDto {
  @ApiProperty({
    type: [NotionPageReorderItemDto],
    example: [
      { id: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109', parentId: null, sortOrder: 0 },
      { id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890', parentId: null, sortOrder: 1 },
    ],
  })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NotionPageReorderItemDto)
  items!: NotionPageReorderItemDto[];
}
