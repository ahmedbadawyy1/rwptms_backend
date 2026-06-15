export const NOTION_PAGE_KINDS = [
  'folder',
  'page',
  'todo_list',
  'note',
  'doc',
] as const;

export const NOTION_BLOCK_TYPES = [
  'paragraph',
  'heading_1',
  'heading_2',
  'heading_3',
  'todo',
  'checklist_item',
  'bulleted_list_item',
  'numbered_list_item',
  'quote',
  'code',
  'divider',
  'child_page',
  'image',
  'table',
  'callout',
  'toggle',
] as const;

export const NOTION_COLLABORATOR_PERMISSIONS = ['view', 'comment', 'edit'] as const;

export const NOTION_DOC_TYPES = [
  'meeting_minutes',
  'sop',
  'documentation',
] as const;
