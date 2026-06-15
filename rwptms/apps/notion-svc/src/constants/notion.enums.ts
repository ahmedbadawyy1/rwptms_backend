export const PAGE_KINDS = [
  'folder',
  'page',
  'todo_list',
  'note',
  'doc',
] as const;
export type PageKind = (typeof PAGE_KINDS)[number];

export const BLOCK_TYPES = [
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
export type BlockType = (typeof BLOCK_TYPES)[number];

export const COLLABORATOR_PERMISSIONS = ['view', 'comment', 'edit'] as const;
export type CollaboratorPermission = (typeof COLLABORATOR_PERMISSIONS)[number];

export const SHARE_PERMISSIONS = ['view'] as const;
export type SharePermission = (typeof SHARE_PERMISSIONS)[number];

export const DEFAULT_KANBAN_COLUMNS = [
  { id: 'todo', title: 'To Do', color: 'gray' },
  { id: 'in_progress', title: 'In Progress', color: 'blue' },
  { id: 'done', title: 'Done', color: 'green' },
] as const;

export function defaultTodoListMetadata() {
  return {
    view: 'list' as const,
    kanban: {
      columns: [...DEFAULT_KANBAN_COLUMNS],
      defaultColumnId: 'todo',
    },
  };
}
