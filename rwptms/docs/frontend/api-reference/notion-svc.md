# notion-svc — API Reference

Gateway paths: **`/v1/notion/pages`**, **`/v1/notion/assets`**, **`/v1/public/notion/pages`**
Auth: Bearer workspace JWT (except public share). Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/27-notion-app.md](../../api/27-notion-app.md) · [frontend integration](../../api/28-notion-frontend-integration.md)

---

## Pages — `/v1/notion/pages`

### GET `/notion/pages`
| **Query** | `search?`, `parentId?` |
| **Response `data`** | `Page[]` (sidebar tree) — `{ id, title, icon?, parentId?, order }` |

### POST `/notion/pages`
| **Body** | `{ title, parentId?, icon? }` |
| **Response `data`** | Created page |

### PATCH `/notion/pages/reorder`
| **Body** | `{ pages: [{ id, parentId?, order }] }` |
| **Response `data`** | `{ reordered: true }` |

### GET `/notion/pages/:id`
| **Response `data`** | `{ page, blocks: Block[] }` (block tree) |

### GET `/notion/pages/:id/kanban`
| **Response `data`** | Kanban view of a database page |

### PATCH `/notion/pages/:id`
| **Body** | `{ title?, icon?, coverUrl? }` |
| **Response `data`** | Updated page |

### DELETE `/notion/pages/:id` — `{ deleted: true }`

---

## Blocks

### PUT `/notion/pages/:id/blocks`
| **Body** | `{ blocks: Block[] }` — batch save |
| **Response `data`** | `{ saved: number }` |

### POST `/notion/pages/:id/blocks`
| **Body** | `{ type, content, afterBlockId? }` |
| **Response `data`** | Created block |

### PATCH `/notion/pages/:pageId/blocks/:blockId`
| **Body** | `{ content?, type? }` |
| **Response `data`** | Updated block |

### DELETE `/notion/pages/:pageId/blocks/:blockId` — `{ deleted }`

### POST `/notion/pages/:id/images`
| **Body** | multipart `file` |
| **Response `data`** | `{ url }` for image block |

### GET `/notion/assets/*path` — serve uploaded image (stream)

---

## Comments

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| GET | `/notion/pages/:id/comments` | — | Threaded comments |
| POST | `/notion/pages/:id/comments` | `{ body, parentId? }` | Comment |
| PATCH | `/notion/pages/:id/comments/:commentId` | `{ body }` | Updated |
| DELETE | `/notion/pages/:id/comments/:commentId` | — | soft delete |

---

## Collaborators

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| GET | `/notion/pages/:id/collaborators` | — | `Collaborator[]` |
| POST | `/notion/pages/:id/collaborators` | `{ email, permission }` | Invited |
| PATCH | `/notion/pages/:id/collaborators/:userId` | `{ permission }` | Updated |
| DELETE | `/notion/pages/:id/collaborators/:userId` | — | Removed |

---

## Public sharing

### POST `/notion/pages/:id/share`
| **Body** | `{ regenerate? }` |
| **Response `data`** | `{ shareToken, url, public: true }` |

### PATCH `/notion/pages/:id/share`
| **Body** | `{ allowComments?, expiresAt? }` |
| **Response `data`** | Updated share settings |

### DELETE `/notion/pages/:id/share` — revoke link

### GET `/public/notion/pages/:shareToken`  · **no auth**
| **Response `data`** | `{ page, blocks }` (read-only) |

---

## Frontend

- [../apps/notion-svc/customer-portal.md](../apps/notion-svc/customer-portal.md)
