import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApiSuccessEnvelopeDto } from '../../../common/dto/api-envelope.dto';
import { NOTION_BLOCK_TYPES, NOTION_PAGE_KINDS } from './notion.enums';

export class NotionPageSummaryDto {
  @ApiProperty({ example: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109' })
  id!: string;

  @ApiProperty({ example: 'Weekly Tasks' })
  title!: string;

  @ApiProperty({ enum: NOTION_PAGE_KINDS, example: 'todo_list' })
  pageKind!: string;

  @ApiPropertyOptional({
    example: 'f8fb87e8-8b12-43e6-8e76-0f4f8fa675bf',
    nullable: true,
  })
  parentId?: string | null;

  @ApiPropertyOptional({ example: '✅', nullable: true })
  icon?: string | null;

  @ApiProperty({ example: 0 })
  sortOrder!: number;

  @ApiProperty({ example: false })
  isArchived!: boolean;

  @ApiProperty({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  ownerId!: string;

  @ApiProperty({ example: '2026-06-13T08:15:00.000Z' })
  updatedAt!: string;

  @ApiProperty({ example: '2026-06-13T08:00:00.000Z' })
  createdAt!: string;
}

export class NotionProgressDto {
  @ApiProperty({ example: 5 })
  total!: number;

  @ApiProperty({ example: 2 })
  completed!: number;

  @ApiProperty({ example: 40 })
  percent!: number;
}

export class NotionBlockNodeDto {
  @ApiProperty({ example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01' })
  id!: string;

  @ApiProperty({ enum: NOTION_BLOCK_TYPES, example: 'todo' })
  type!: string;

  @ApiProperty({
    example: {
      text: 'Ship Notion module',
      checked: false,
      status: 'in_progress',
      dueAt: '2026-06-20T17:00:00.000Z',
      priority: 'high',
    },
  })
  content!: Record<string, unknown>;

  @ApiProperty({ example: 1 })
  sortOrder!: number;

  @ApiPropertyOptional({ example: null, nullable: true })
  parentBlockId?: string | null;

  @ApiProperty({
    type: () => [NotionBlockNodeDto],
    example: [
      {
        id: 'd4e5f6a7-8b9c-0d12-3456-789abcdef012',
        type: 'checklist_item',
        content: { text: 'Write API docs', checked: false },
        sortOrder: 0,
        parentBlockId: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01',
        children: [],
      },
    ],
  })
  children!: NotionBlockNodeDto[];
}

export class NotionPageDetailDto {
  @ApiProperty({
    example: {
      id: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
      title: 'Weekly Tasks',
      pageKind: 'todo_list',
      parentId: null,
      icon: '✅',
      sortOrder: 0,
      isArchived: false,
      ownerId: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f',
      metadata: {
        view: 'list',
        kanban: {
          columns: [
            { id: 'todo', title: 'To Do', color: 'gray' },
            { id: 'in_progress', title: 'In Progress', color: 'blue' },
            { id: 'done', title: 'Done', color: 'green' },
          ],
          defaultColumnId: 'todo',
        },
      },
      progress: { total: 5, completed: 2, percent: 40 },
      updatedAt: '2026-06-13T08:15:00.000Z',
      createdAt: '2026-06-13T08:00:00.000Z',
    },
  })
  page!: Record<string, unknown>;

  @ApiProperty({ type: [NotionBlockNodeDto] })
  blocks!: NotionBlockNodeDto[];

  @ApiProperty({ type: [NotionPageSummaryDto] })
  children!: NotionPageSummaryDto[];
}

export class NotionKanbanTaskDto {
  @ApiProperty({ example: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01' })
  blockId!: string;

  @ApiProperty({ example: 'Ship Notion module' })
  text!: string;

  @ApiProperty({ example: false })
  checked!: boolean;

  @ApiProperty({ example: 'in_progress' })
  status!: string;

  @ApiPropertyOptional({ example: '2026-06-20T17:00:00.000Z' })
  dueAt?: string;

  @ApiPropertyOptional({ example: 'high' })
  priority?: string;

  @ApiProperty({ example: 1 })
  sortOrder!: number;
}

export class NotionKanbanColumnDto {
  @ApiProperty({ example: 'in_progress' })
  id!: string;

  @ApiProperty({ example: 'In Progress' })
  title!: string;

  @ApiPropertyOptional({ example: 'blue' })
  color?: string;

  @ApiProperty({ type: [NotionKanbanTaskDto] })
  tasks!: NotionKanbanTaskDto[];
}

export class NotionKanbanViewDto {
  @ApiProperty({
    example: {
      id: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
      title: 'Weekly Tasks',
      metadata: { view: 'board', kanban: { columns: [] } },
    },
  })
  page!: Record<string, unknown>;

  @ApiProperty({ type: [NotionKanbanColumnDto] })
  columns!: NotionKanbanColumnDto[];

  @ApiProperty({ type: NotionProgressDto })
  progress!: NotionProgressDto;
}

export class NotionShareLinkDto {
  @ApiProperty({ example: 'xK9mP2nQ7rT4vW8yZ1aB3cD5e' })
  shareToken!: string;

  @ApiProperty({ example: true })
  isEnabled!: boolean;

  @ApiPropertyOptional({
    example: '2026-12-31T23:59:59.000Z',
    nullable: true,
  })
  expiresAt?: string | null;

  @ApiProperty({
    example: 'http://localhost:5173/shared/notion/xK9mP2nQ7rT4vW8yZ1aB3cD5e',
  })
  shareUrl!: string;
}

export class NotionCollaboratorDto {
  @ApiProperty({ example: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' })
  userId!: string;

  @ApiProperty({ example: 'edit' })
  permission!: string;

  @ApiProperty({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  invitedBy!: string;

  @ApiProperty({ example: '2026-06-13T09:00:00.000Z' })
  invitedAt!: string;
}

export class NotionCommentDto {
  @ApiProperty({ example: 'f1e2d3c4-b5a6-7890-fedc-ba0987654321' })
  id!: string;

  @ApiProperty({ example: '8d57c3d1-6c65-4e9c-8b2a-ea8c8d2b1b8f' })
  authorId!: string;

  @ApiProperty({ example: 'Please review section 2 before Friday.' })
  body!: string;

  @ApiPropertyOptional({ example: null, nullable: true })
  parentCommentId?: string | null;

  @ApiProperty({ example: '2026-06-13T10:30:00.000Z' })
  createdAt!: string;

  @ApiProperty({ example: '2026-06-13T10:30:00.000Z' })
  updatedAt!: string;

  @ApiProperty({ type: () => [NotionCommentDto], example: [] })
  replies!: NotionCommentDto[];
}

export class NotionImageUploadDto {
  @ApiProperty({
    example:
      'http://localhost:3000/v1/notion/assets/uploads/notion-images/org-id/page-id/uuid.png',
  })
  url!: string;

  @ApiProperty({
    example: 'uploads/notion-images/org-id/page-id/uuid.png',
  })
  key!: string;
}

export class NotionPublicPageDto {
  @ApiProperty({ example: 'Onboarding SOP' })
  title!: string;

  @ApiProperty({ enum: NOTION_PAGE_KINDS, example: 'doc' })
  pageKind!: string;

  @ApiPropertyOptional({ example: 'sop' })
  docType?: string;

  @ApiPropertyOptional({ example: '📄', nullable: true })
  icon?: string | null;

  @ApiProperty({ example: '2026-06-13T08:15:00.000Z' })
  updatedAt!: string;

  @ApiProperty({ type: [NotionBlockNodeDto] })
  blocks!: NotionBlockNodeDto[];
}

export class NotionActionResultDto {
  @ApiProperty({ example: true })
  success?: boolean;

  @ApiPropertyOptional({ example: true })
  deleted?: boolean;

  @ApiPropertyOptional({ example: true })
  revoked?: boolean;

  @ApiPropertyOptional({ example: true })
  removed?: boolean;

  @ApiPropertyOptional({ example: 2 })
  updated?: number;
}

export class NotionPageSummaryResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionPageSummaryDto })
  data!: NotionPageSummaryDto;
}

export class NotionPageListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [NotionPageSummaryDto] })
  data!: NotionPageSummaryDto[];
}

export class NotionPageDetailResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionPageDetailDto })
  data!: NotionPageDetailDto;
}

export class NotionKanbanResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionKanbanViewDto })
  data!: NotionKanbanViewDto;
}

export class NotionBlockTreeResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    example: {
      blocks: [
        {
          id: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01',
          type: 'todo',
          content: { text: 'Ship feature', checked: false, status: 'todo' },
          sortOrder: 0,
          parentBlockId: null,
          children: [],
        },
      ],
    },
  })
  data!: { blocks: NotionBlockNodeDto[] };
}

export class NotionBlockResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({
    example: {
      id: 'c3f4a5b6-7d8e-9f01-2345-6789abcdef01',
      pageId: '20bbd22b-d2bf-4b4f-bd9b-5848f6dff109',
      type: 'paragraph',
      content: { text: 'Standup notes.' },
      sortOrder: 0,
      parentBlockId: null,
    },
  })
  data!: Record<string, unknown>;
}

export class NotionShareResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionShareLinkDto })
  data!: NotionShareLinkDto;
}

export class NotionCollaboratorListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [NotionCollaboratorDto] })
  data!: NotionCollaboratorDto[];
}

export class NotionCollaboratorResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionCollaboratorDto })
  data!: NotionCollaboratorDto;
}

export class NotionCommentListResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: [NotionCommentDto] })
  data!: NotionCommentDto[];
}

export class NotionCommentResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionCommentDto })
  data!: NotionCommentDto;
}

export class NotionImageUploadResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionImageUploadDto })
  data!: NotionImageUploadDto;
}

export class NotionPublicPageResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionPublicPageDto })
  data!: NotionPublicPageDto;
}

export class NotionActionResponseDto extends ApiSuccessEnvelopeDto {
  @ApiProperty({ type: NotionActionResultDto })
  data!: NotionActionResultDto;
}
