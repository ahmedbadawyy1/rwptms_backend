# Notion Workspace — Frontend integration guide

Base URL: **`/v1`**. Authenticated routes require **`Authorization: Bearer <access_token>`**.

Backend API reference: [27-notion-app.md](./27-notion-app.md)  
Swagger tags: **Notion — Pages**, **Notion — Blocks**, **Notion — Share**, **Notion — Collaborators**, **Notion — Comments**, **Notion — Public**, **Notion — Assets**

---

## 1) What this app is

A **Notion-style workspace** inside RWPTMS. Each org member gets their own pages and can share them with teammates.

| Feature | Description |
|--------|-------------|
| **Sidebar tree** | Hierarchical pages: folders, docs, notes, generic pages, todo lists |
| **Block editor** | Rich content blocks (headings, lists, code, images, tables, callouts, toggles) |
| **Todo lists + Kanban** | Task blocks with status columns, due dates, reminders, checklist sub-items |
| **Collaboration** | Invite org members by email with `view` / `comment` / `edit` |
| **Comments** | Threaded comments on any page the user can access |
| **Public share** | Owner generates a read-only link — no login required |
| **Reminders** | Backend emails/notifies page owner when a todo `reminderAt` is due |

There is **no separate org-admin API** for Notion. Org admins and employees use the **same endpoints**. Access is controlled **per page** (owner vs collaborator), not by global role.

---

## 2) Admin vs regular user — what to build

### Everyone (employee + admin)

Same UI and APIs. Show the Notion app in the main nav when the user is logged in.

| Capability | Who can do it |
|-----------|----------------|
| Create pages | Any logged-in org member |
| View own pages + pages shared with them | Owner or collaborator (`view`+) |
| Edit blocks / rename page | Owner or collaborator with `edit` |
| Add comments | Owner or collaborator with `comment` or `edit` |
| View Kanban / list view | Anyone with `view`+ on a `todo_list` page |
| Reorder sidebar | Anyone with `edit` on affected pages |

### Page owner only

Show these controls only when `page.ownerId === currentUser.id`:

| Action | API |
|--------|-----|
| Delete page | `DELETE /v1/notion/pages/:id` |
| Invite / change / remove collaborators | `POST/PATCH/DELETE …/collaborators` |
| Create / update / revoke public share link | `POST/PATCH/DELETE …/share` |

### Collaborator (not owner)

- Sees the page in sidebar via `GET /v1/notion/pages`
- Permission level comes from invite: `view` → read-only UI, `comment` → + comment box, `edit` → full editor
- **Cannot** delete the page, manage collaborators, or manage public links

### Org admin / manager

**No extra Notion powers.** They only see pages they own or were invited to. Do not build a separate “admin Notion dashboard” unless product asks for it later.

### Public visitor (no login)

- Route: `/shared/notion/:shareToken` (frontend)
- API: `GET /v1/public/notion/pages/:shareToken` — **no auth header**
- Read-only; no comments, edit, or share controls

---

## 3) Frontend routes to add

| Route | Purpose |
|-------|---------|
| `/notion` | Workspace home — sidebar + empty state |
| `/notion/pages/:pageId` | Page editor / todo list / doc view |
| `/shared/notion/:shareToken` | Public read-only page (no auth) |

Deep-link from notifications: `notion_page` entity type → `/notion/pages/{pageId}`.

Share URL returned by API uses `PUBLIC_APP_URL` + `/shared/notion/{shareToken}` — your public route must match.

---

## 4) Recommended load flow

### On opening Notion

```
1. GET /v1/notion/pages?parentId=null&archived=false
   → Build sidebar tree (recursive fetch children or load on expand)

2. User selects a page
   → GET /v1/notion/pages/:id
   → Render block tree + child pages + progress (todo lists)

3. If pageKind === 'todo_list' and view === 'board'
   → GET /v1/notion/pages/:id/kanban
   → Render columns from response (or use metadata.kanban from page detail)
```

### Resolve current user’s role on a page

```ts
type PageRole = 'owner' | 'view' | 'comment' | 'edit' | null;

function resolveRole(page: { ownerId: string }, collaborators: Collaborator[], me: string): PageRole {
  if (page.ownerId === me) return 'owner';
  return collaborators.find((c) => c.userId === me)?.permission ?? null;
}
```

Fetch collaborators when opening the share/settings panel:

`GET /v1/notion/pages/:id/collaborators`

---

## 5) Permission matrix (UI gating)

| Action | Min role |
|--------|----------|
| View page & blocks | `view` |
| List / read comments | `view` |
| Post comment | `comment` |
| Edit blocks, upload images, rename page, reorder sidebar | `edit` |
| Invite collaborators, public share, delete page | `owner` |

On `403` / `FORBIDDEN`, show “You don’t have access” and hide edit controls.

---

## 6) Page kinds — what to render

| `pageKind` | Frontend treatment |
|------------|-------------------|
| `folder` | Sidebar container only; optional empty state when opened |
| `page` | Generic block editor |
| `note` | Same as page; can use simpler editor chrome |
| `doc` | Block editor + optional `metadata.docType` badge (`meeting_minutes`, `sop`, `documentation`) |
| `todo_list` | List view (blocks) **or** Kanban (`metadata.view`: `list` \| `board`) |

### Create page

```http
POST /v1/notion/pages
Content-Type: application/json

{
  "title": "Weekly Tasks",
  "pageKind": "todo_list",
  "parentId": null,
  "icon": "✅"
}
```

`todo_list` pages get default Kanban columns in `metadata` automatically.

---

## 7) Block editor — types & content shapes

### Block types

**Text:** `paragraph`, `heading_1`, `heading_2`, `heading_3`, `quote`, `code`, `divider`, `bulleted_list_item`, `numbered_list_item`

**Tasks:** `todo`, `checklist_item` (child of `todo` via `parentBlockId`)

**Rich:** `image`, `table`, `callout`, `toggle` (children nested under toggle)

**Navigation:** `child_page`

### Content examples

```ts
// paragraph / headings / quote / code / list items
{ text: 'Hello world' }

// todo (Kanban card)
{
  text: 'Ship feature',
  checked: false,
  status: 'todo',           // 'todo' | 'in_progress' | 'done' (or custom column ids)
  dueAt: '2026-06-20T09:00:00Z',
  reminderAt: '2026-06-19T09:00:00Z',
  priority: 'high'          // optional: 'low' | 'medium' | 'high'
}

// checklist_item (under todo)
{ text: 'Write tests', checked: false }

// image (upload first — see §9)
{ url: 'https://api…/v1/notion/assets/uploads/notion-images/…', caption: 'Diagram' }

// table
{ hasHeader: true, rows: [['Name', 'Role'], ['Alice', 'Dev']] }

// callout
{ text: 'Important', emoji: '💡', color: 'yellow' }

// toggle
{ title: 'Click to expand', collapsed: false }
```

### Tree structure

`GET /v1/notion/pages/:id` returns `blocks` as a **nested tree** (`children[]`). When saving, send flat `upsert` with `parentBlockId` or use `reorder`.

### Primary save endpoint (debounce ~500–1500ms)

```http
PUT /v1/notion/pages/:pageId/blocks
Content-Type: application/json

{
  "upsert": [
    { "id": "client-uuid-1", "type": "paragraph", "sortOrder": 0, "content": { "text": "Updated" } },
    { "type": "todo", "sortOrder": 1, "content": { "text": "New task", "checked": false, "status": "todo" } }
  ],
  "delete": ["uuid-to-remove"],
  "reorder": [{ "id": "client-uuid-1", "parentBlockId": null, "sortOrder": 2 }]
}
```

**Tip:** Generate block `id` on the client (UUID v4) before first save so upserts stay stable.

### Quick updates (checkbox, Kanban drag)

```http
PATCH /v1/notion/pages/:pageId/blocks/:blockId
{ "content": { "checked": true, "status": "done" } }
```

---

## 8) Kanban board

Only for `pageKind === 'todo_list'`.

```http
GET /v1/notion/pages/:id/kanban
```

Response: `columns[]` each with `tasks[]` (`blockId`, `text`, `status`, `dueAt`, …) + `progress`.

**Drag task to another column:**

```http
PATCH /v1/notion/pages/:pageId/blocks/:blockId
{ "content": { "status": "in_progress" } }
```

Optionally update `sortOrder` via batch `reorder` after drop.

**Customize columns (owner/edit):**

```http
PATCH /v1/notion/pages/:id
{
  "metadata": {
    "view": "board",
    "kanban": {
      "columns": [
        { "id": "todo", "title": "To Do", "color": "gray" },
        { "id": "in_progress", "title": "In Progress", "color": "blue" },
        { "id": "done", "title": "Done", "color": "green" }
      ],
      "defaultColumnId": "todo"
    }
  }
}
```

---

## 9) Image upload

```ts
const form = new FormData();
form.append('file', file, file.name);

const res = await fetch(`${API_BASE}/v1/notion/pages/${pageId}/images`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: form, // do not set Content-Type
});
const { data } = await res.json();
// data.url → use in image block content.url
```

Images are served at `GET /v1/notion/assets/{key}` — **no auth required**.

---

## 10) Collaboration UI

### List collaborators

`GET /v1/notion/pages/:id/collaborators`

### Invite (owner only)

```http
POST /v1/notion/pages/:id/collaborators
{ "email": "colleague@company.com", "permission": "edit" }
```

- Email must match an **active org member**
- Invitee gets in-app notification (`notion_collaborator_invited`) + email
- Deep-link notification → `/notion/pages/{pageId}`

### Change permission / remove

```http
PATCH /v1/notion/pages/:id/collaborators/:userId
{ "permission": "view" }

DELETE /v1/notion/pages/:id/collaborators/:userId
```

Resolve `userId` → name/avatar via your existing Users API cache.

---

## 11) Comments UI

```http
GET  /v1/notion/pages/:id/comments          → threaded tree (replies in replies[])
POST /v1/notion/pages/:id/comments          → { "body": "…", "parentCommentId": "…" }
PATCH /v1/notion/pages/:id/comments/:commentId
DELETE /v1/notion/pages/:id/comments/:commentId
```

- Show comment panel if role ≥ `comment`
- Edit/delete own comments; page **owner** can moderate any comment
- Resolve `authorId` via Users API for display names

---

## 12) Public share UI (owner only)

```http
POST   /v1/notion/pages/:id/share     → { "expiresAt": "2026-12-31T23:59:59Z" }  (optional)
PATCH  /v1/notion/pages/:id/share     → { "isEnabled": false, "expiresAt": null }
DELETE /v1/notion/pages/:id/share     → revoke
```

Response includes `shareToken`, `shareUrl`, `isEnabled`, `expiresAt`.

**Public page (no auth):**

```http
GET /v1/public/notion/pages/:shareToken
```

Returns `title`, `pageKind`, `icon`, `blocks` — no `ownerId` / org ids. Rate limit: 60 req/min/IP.

Build a minimal read-only renderer (same block components, no toolbar).

---

## 13) Sidebar reorder & archive

**Reorder (drag in sidebar):**

```http
PATCH /v1/notion/pages/reorder
{
  "items": [
    { "id": "page-uuid-1", "parentId": null, "sortOrder": 0 },
    { "id": "page-uuid-2", "parentId": "folder-uuid", "sortOrder": 1 }
  ]
}
```

**Archive:**

```http
PATCH /v1/notion/pages/:id
{ "isArchived": true }
```

List archived: `GET /v1/notion/pages?archived=true`

---

## 14) Notifications to handle

| Type | When | Frontend action |
|------|------|-----------------|
| `notion_collaborator_invited` | Someone shared a page | Navigate to `/notion/pages/{entityId}` |
| Todo reminder email | `reminderAt` passed on a todo block | Optional: show in-app bell if you add a type later |

Notification payload includes `entityType: 'notion_page'` and `entityId: pageId`.

---

## 15) Full API quick reference

### Pages

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/v1/notion/pages` | Yes | `?parentId=null&kind=&archived=` |
| POST | `/v1/notion/pages` | Yes | Create |
| GET | `/v1/notion/pages/:id` | Yes | Detail + blocks + children |
| GET | `/v1/notion/pages/:id/kanban` | Yes | `todo_list` only |
| PATCH | `/v1/notion/pages/:id` | Yes | Update metadata |
| PATCH | `/v1/notion/pages/reorder` | Yes | Sidebar reorder |
| DELETE | `/v1/notion/pages/:id` | Yes | Owner only |

### Blocks

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| PUT | `/v1/notion/pages/:id/blocks` | Yes | Batch save (main editor) |
| POST | `/v1/notion/pages/:id/blocks` | Yes | Create one block |
| PATCH | `/v1/notion/pages/:pageId/blocks/:blockId` | Yes | Partial update |
| DELETE | `/v1/notion/pages/:pageId/blocks/:blockId` | Yes | Delete block |
| POST | `/v1/notion/pages/:id/images` | Yes | Multipart `file` |

### Share / Public

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| POST/PATCH/DELETE | `/v1/notion/pages/:id/share` | Yes | Owner only |
| GET | `/v1/public/notion/pages/:shareToken` | **No** | Public read |

### Collaborators & Comments

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET/POST/PATCH/DELETE | `/v1/notion/pages/:id/collaborators` | Yes | Invite = owner only |
| GET/POST/PATCH/DELETE | `/v1/notion/pages/:id/comments` | Yes | Comment role required for write |

### Assets

| Method | Path | Auth | Notes |
|--------|------|------|-------|
| GET | `/v1/notion/assets/*` | **No** | Image CDN URL from upload |

---

## 16) Response envelope

Same as rest of RWPTMS:

```json
{
  "data": { ... },
  "requestId": "optional-uuid"
}
```

Errors: HTTP 4xx/5xx with `{ "code": "FORBIDDEN", "message": "Access denied" }`.

---

## 17) TypeScript types (copy-friendly)

```ts
export type NotionPageKind = 'folder' | 'page' | 'todo_list' | 'note' | 'doc';
export type NotionBlockType =
  | 'paragraph' | 'heading_1' | 'heading_2' | 'heading_3'
  | 'todo' | 'checklist_item' | 'bulleted_list_item' | 'numbered_list_item'
  | 'quote' | 'code' | 'divider' | 'child_page'
  | 'image' | 'table' | 'callout' | 'toggle';

export type CollaboratorPermission = 'view' | 'comment' | 'edit';

export interface NotionPageSummary {
  id: string;
  title: string;
  pageKind: NotionPageKind;
  parentId: string | null;
  icon: string | null;
  sortOrder: number;
  isArchived: boolean;
  ownerId: string;
  createdAt: string;
  updatedAt: string;
}

export interface NotionBlockNode {
  id: string;
  type: NotionBlockType;
  content: Record<string, unknown>;
  sortOrder: number;
  parentBlockId: string | null;
  children: NotionBlockNode[];
}

export interface NotionPageDetail {
  page: NotionPageSummary & {
    metadata?: Record<string, unknown>;
    progress?: { total: number; completed: number; percent: number };
  };
  blocks: NotionBlockNode[];
  children: NotionPageSummary[];
}
```

---

## 18) Frontend implementation checklist

### Phase 1 — MVP

- [ ] Add `/notion` route + nav item
- [ ] Sidebar: list root pages, expand folders, create page modal (pick `pageKind`)
- [ ] Page view: fetch detail, render block tree (paragraph, headings, todo, divider)
- [ ] Editor: debounced `PUT …/blocks` batch save
- [ ] Todo list: checkbox via `PATCH …/blocks/:id`
- [ ] Owner: delete page, rename, archive

### Phase 2 — Tasks & sharing

- [ ] Kanban view for `todo_list` (`GET …/kanban`, drag → `PATCH` status)
- [ ] Due date + reminder fields on todo blocks
- [ ] Collaborator modal (invite by email, permission dropdown)
- [ ] Comments panel (threaded)
- [ ] Compute and hide edit UI based on owner/collaborator role

### Phase 3 — Polish

- [ ] Rich blocks: image upload, table, callout, toggle
- [ ] Public share modal + `/shared/notion/:token` page
- [ ] Sidebar drag-and-drop reorder
- [ ] Notification deep-links for `notion_collaborator_invited`
- [ ] Empty states, loading skeletons, 403 handling

### Suggested component map

```
NotionApp/
  NotionSidebar.tsx       # tree, create, reorder
  NotionPageView.tsx      # routes by pageKind
  BlockEditor/
    BlockRenderer.tsx     # switch on block.type
    blocks/*.tsx          # Paragraph, Todo, Image, …
  KanbanBoard.tsx
  CollaboratorPanel.tsx
  CommentThread.tsx
  ShareLinkModal.tsx
PublicNotionPage.tsx      # no auth, read-only
```

---

## 19) Local dev

Gateway must run with `notion-svc` connected (NATS). Swagger: `http://localhost:3000/api/docs` → filter **Notion —**.

```bash
docker compose up -d postgres-notion nats
pnpm run start:dev:notion-svc
pnpm run start:dev:gateway
```
