import {
  IsArray,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { NOTION_BLOCK_TYPES } from './notion.enums';

export class NotionBlockUpsertDto {
  @ApiPropertyOptional({
    example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01',
    description: 'Stable block id (client-generated UUID recommended).',
  })
  @IsOptional()
  @IsUUID()
  id?: string;

  @ApiProperty({
    enum: NOTION_BLOCK_TYPES,
    example: 'todo',
  })
  @IsIn(NOTION_BLOCK_TYPES)
  type!: string;

  @ApiPropertyOptional({
    example: null,
    nullable: true,
    description: 'Parent block id for nested content (checklist under todo, toggle children).',
  })
  @IsOptional()
  @IsUUID()
  parentBlockId?: string | null;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({
    example: {
      text: 'Ship Notion module',
      checked: false,
      status: 'todo',
      dueAt: '2026-06-20T17:00:00.000Z',
      reminderAt: '2026-06-19T09:00:00.000Z',
      priority: 'high',
    },
    description:
      'Type-specific payload. Examples: `paragraph` → `{ text }`, `image` → `{ url, caption }`, ' +
      '`table` → `{ hasHeader, rows }`, `callout` → `{ text, emoji, color }`, `toggle` → `{ title, collapsed }`.',
  })
  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;
}

export class NotionBlockReorderDto {
  @ApiProperty({ example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01' })
  @IsUUID()
  id!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @IsUUID()
  parentBlockId?: string | null;

  @ApiProperty({ example: 2 })
  @IsInt()
  sortOrder!: number;
}

export class BatchSaveNotionBlocksDto {
  @ApiPropertyOptional({
    type: [NotionBlockUpsertDto],
    example: [
      {
        type: 'heading_1',
        sortOrder: 0,
        content: { text: 'Sprint goals' },
      },
      {
        type: 'todo',
        sortOrder: 1,
        content: {
          text: 'Ship Notion module',
          checked: false,
          status: 'in_progress',
          dueAt: '2026-06-20T17:00:00.000Z',
        },
      },
      {
        id: 'd4e5f6a7-8b9c-0d12-3456-789abcdef012',
        type: 'checklist_item',
        parentBlockId: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01',
        sortOrder: 0,
        content: { text: 'Write API docs', checked: false },
      },
    ],
  })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NotionBlockUpsertDto)
  upsert?: NotionBlockUpsertDto[];

  @ApiPropertyOptional({
    type: [String],
    example: ['e5f6a7b8-9c0d-1234-5678-90abcdef1234'],
  })
  @IsOptional()
  @IsArray()
  @IsUUID('4', { each: true })
  delete?: string[];

  @ApiPropertyOptional({ type: [NotionBlockReorderDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => NotionBlockReorderDto)
  reorder?: NotionBlockReorderDto[];
}

export class CreateNotionBlockDto {
  @ApiProperty({ enum: NOTION_BLOCK_TYPES, example: 'paragraph' })
  @IsIn(NOTION_BLOCK_TYPES)
  type!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  @IsOptional()
  @IsUUID()
  parentBlockId?: string | null;

  @ApiPropertyOptional({ example: 3 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({
    example: { text: 'Meeting notes from standup.' },
  })
  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;
}

export class UpdateNotionBlockDto {
  @ApiPropertyOptional({ enum: NOTION_BLOCK_TYPES })
  @IsOptional()
  @IsIn(NOTION_BLOCK_TYPES)
  type?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID()
  parentBlockId?: string | null;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @IsInt()
  sortOrder?: number;

  @ApiPropertyOptional({
    example: { status: 'done', checked: true },
    description: 'Merged into existing block content.',
  })
  @IsOptional()
  @IsObject()
  content?: Record<string, unknown>;
}
