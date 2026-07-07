# search — API Reference

Gateway path: **`/v1/search`** (Meilisearch-backed, ILIKE fallback)
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

> Search is a gateway feature, not a standalone microservice. Indexes are kept fresh
> by task-svc / project-svc events; backfill is an org-admin action.

---

### GET `/search`
| **Query** | `q` (required), `type?` (`task`|`project`), `projectId?`, `page?`, `limit?` |
| **Response `data`** | |

```typescript
{
  hits: Array<{
    id: string;
    type: 'task' | 'project';
    title: string;
    snippet?: string;
    key?: string;          // e.g. "PROJ-42"
    projectId?: string;
    url?: string;
  }>;
  total: number;
  processingTimeMs?: number;
}
```

**Frontend:** Debounced global search / Cmd+K palette.

### POST `/search/reindex`  · `org_admin`
| **Body** | `{ types?: ('task'|'project')[] }` |
| **Response `data`** | `{ queued: true, message }` |

**Frontend:** Settings → "Rebuild search index" button; show toast, results appear within seconds.

---

## Related

- Documents indexed from [task-svc.md](./task-svc.md) and [project-svc.md](./project-svc.md)
