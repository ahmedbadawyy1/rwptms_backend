# notion-svc — Customer SaaS Portal

**Gateway:** `/v1/notion/pages`, `/v1/notion/assets`, `/v1/public/notion/pages`  
**Entitlement:** `workspace.notion`

---

## 1. Pages

| Route | Description |
|-------|-------------|
| `/notion` | Page tree + editor |
| `/notion/:pageId` | Single page |
| `/public/wiki/:token` | Public share (no auth) |

---

## 2. APIs

| Method | Path |
|--------|------|
| GET/POST | `/notion/pages` |
| GET | `/notion/pages/tree` |
| GET/PATCH/DELETE | `/notion/pages/:id` |
| GET/POST/PATCH/DELETE | `/notion/pages/:id/blocks` |
| GET/POST/DELETE | `/notion/pages/:id/collaborators` |
| GET/POST | `/notion/pages/:id/comments` |
| POST | `/notion/pages/:id/share` |
| POST | `/notion/assets/upload` |
| GET | `/public/notion/pages/:token` |

---

## 3. Editor UX

- Left sidebar: collapsible tree
- Center: block editor (slash commands)
- Right: comments / collaborators (optional drawer)
- Share modal: public link toggle, copy URL

---

## 4. Block types

Render based on API `type`: paragraph, heading1-3, bulleted_list, numbered_list, todo, code, image, divider.

Debounce saves: `PATCH` block content 500ms after typing stop.

---

## 5. Checklist

- [ ] Page tree navigation
- [ ] Block editor with create/delete/reorder
- [ ] Collaborators + permissions
- [ ] Share link + public page view
- [ ] Image upload via assets endpoint

**Deep dive:** [api/28-notion-frontend-integration.md](../../../api/28-notion-frontend-integration.md)
