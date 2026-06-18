# Notion App API

Unified Notion-style workspace: pages, blocks, Kanban todos, collaboration, comments, public share links, and todo reminders.

**Frontend integration guide:** [28-notion-frontend-integration.md](./28-notion-frontend-integration.md) — features, permissions, routes, and implementation checklist.

Base path: `/v1/notion` (authenticated) and `/v1/public/notion` (anonymous read).

**Interactive Swagger:** `GET /api/docs` — filter by tags **Notion — Pages**, **Notion — Blocks**, **Notion — Share**, **Notion — Collaborators**, **Notion — Comments**, **Notion — Public**. All endpoints include request body examples and response schemas.

**OpenAPI JSON:** `GET /api/docs-json`

## Page kinds

`folder` | `page` | `todo_list` | `note` | `doc`

## Block types

Text: `paragraph`, `heading_1`, `heading_2`, `heading_3`, `quote`, `code`, `divider`, `bulleted_list_item`, `numbered_list_item`

Tasks: `todo`, `checklist_item` (child of `todo`)

Rich: `image`, `table`, `callout`, `toggle` (children via `parentBlockId`)

Navigation: `child_page`

### Todo block content

```json
{
  "text": "Ship feature",
  "checked": false,
  "status": "todo",
  "dueAt": "2026-06-20T09:00:00Z",
  "reminderAt": "2026-06-19T09:00:00Z",
  "priority": "high"
}
```

`status` maps to Kanban columns (`todo`, `in_progress`, `done`).

## Pages

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/v1/notion/pages` | List pages (`?parentId=&kind=&archived=`) |
| POST | `/v1/notion/pages` | Create page |
| GET | `/v1/notion/pages/:id` | Page + block tree + children |
| GET | `/v1/notion/pages/:id/kanban` | Board view (todo_list only) |
| PATCH | `/v1/notion/pages/:id` | Update page |
| PATCH | `/v1/notion/pages/reorder` | Reorder sidebar |
| DELETE | `/v1/notion/pages/:id` | Soft delete (owner) |

## Blocks

| Method | Route | Description |
|--------|-------|-------------|
| PUT | `/v1/notion/pages/:id/blocks` | Batch upsert/delete/reorder |
| POST | `/v1/notion/pages/:id/blocks` | Create block |
| PATCH | `/v1/notion/pages/:pageId/blocks/:blockId` | Update block |
| DELETE | `/v1/notion/pages/:pageId/blocks/:blockId` | Delete block |
| POST | `/v1/notion/pages/:id/images` | Upload image (multipart `file`) |

## Share (public view-only)

| Method | Route | Description |
|--------|-------|-------------|
| POST | `/v1/notion/pages/:id/share` | Create/rotate link |
| PATCH | `/v1/notion/pages/:id/share` | Enable/disable, expiry |
| DELETE | `/v1/notion/pages/:id/share` | Revoke |
| GET | `/v1/public/notion/pages/:shareToken` | Anonymous read |

## Collaborators (org members by email)

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/v1/notion/pages/:id/collaborators` | List |
| POST | `/v1/notion/pages/:id/collaborators` | Invite `{ email, permission }` |
| PATCH | `/v1/notion/pages/:id/collaborators/:userId` | Change permission |
| DELETE | `/v1/notion/pages/:id/collaborators/:userId` | Remove |

Permissions: `view` | `comment` | `edit`

## Comments

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/v1/notion/pages/:id/comments` | Threaded list |
| POST | `/v1/notion/pages/:id/comments` | Add `{ body, parentCommentId? }` |
| PATCH | `/v1/notion/pages/:id/comments/:commentId` | Edit own |
| DELETE | `/v1/notion/pages/:id/comments/:commentId` | Delete |

## Smoke tests

```bash
# Create todo list
curl -sS -X POST http://127.0.0.1:3000/v1/notion/pages \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"title":"Weekly Tasks","pageKind":"todo_list"}'

# Add todo block
curl -sS -X PUT http://127.0.0.1:3000/v1/notion/pages/PAGE_ID/blocks \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"upsert":[{"type":"todo","sortOrder":0,"content":{"text":"Ship feature","checked":false}}]}'

# Public share
curl -sS -X POST http://127.0.0.1:3000/v1/notion/pages/PAGE_ID/share \
  -H "Authorization: Bearer $TOKEN"
curl -sS http://127.0.0.1:3000/v1/public/notion/pages/SHARE_TOKEN
```

## Service

- Microservice: `notion-svc` (NATS)
- Database: `rwptms_notion` (port 5444)
- Env: `NOTION_DB_URL`

Start locally:

```bash
docker compose up -d postgres-notion nats
pnpm run start:dev:notion-svc
```
