# gateway — Customer SaaS Portal

**Portal:** `https://{slug}.taskio.digital`  
**API base:** `https://api.taskio.digital/v1`  
**Auth:** Workspace JWT (`aud: "workspace"`)

**API contracts (request / response):** [api-reference/](../../api-reference/) · [05-API-REQUEST-RESPONSE-GUIDE.md](../../05-API-REQUEST-RESPONSE-GUIDE.md)

The gateway is the **only HTTP entry** for the customer SPA. This doc covers customer-plane routes your frontend calls directly.

---

## 1. What to build

| Layer | Responsibility |
|-------|----------------|
| **API client** | Axios/fetch with interceptors, envelope parsing |
| **Auth module** | Token storage, refresh, jwt-decode |
| **Guards** | Role routes, entitlement sidebar |
| **Feature modules** | One `src/api/*.ts` per domain (delegates to gateway) |

---

## 2. HTTP client setup

```typescript
// src/api/client.ts
import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL, // https://api.taskio.digital/v1
});

api.interceptors.request.use((config) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
});

api.interceptors.response.use(
  (res) => res, // unwrap res.data.data in helpers
  async (err) => {
    if (err.response?.status === 401) {
      const refreshed = await refreshTokens();
      if (refreshed) return api.request(err.config);
      redirectToLogin();
    }
    return Promise.reject(err);
  },
);

export function unwrap<T>(res: { data: { data: T; meta?: unknown } }): T {
  return res.data.data;
}
```

---

## 3. Response contract

```typescript
interface ApiEnvelope<T> {
  data: T;
  meta?: { total?: number; page?: number; limit?: number; totalPages?: number };
  requestId?: string;
}

interface ApiError {
  code: string;       // e.g. FORBIDDEN, FEATURE_NOT_ENTITLED
  message: string;
  requestId?: string;
}
```

Log `requestId` in error toasts for support.

---

## 4. Guards used on customer routes

| Guard | Effect on frontend |
|-------|-------------------|
| `JwtAuthGuard` | 401 without token — redirect login |
| `RolesGuard` | 403 if role too low — show Forbidden page |
| `EntitlementGuard` | 403 `FEATURE_NOT_ENTITLED` — upgrade CTA |
| `WorkspaceOrApiKeyGuard` | Projects/tasks also accept API keys (integrations) |

---

## 5. Customer-only gateway features

These controllers live on gateway but are documented per service. Quick reference:

| Prefix | Service doc | Customer pages |
|--------|-------------|------------------|
| `/auth` | [auth-svc/customer-portal](../auth-svc/customer-portal.md) | Login, signup |
| `/users`, `/teams` | [user-svc](../user-svc/customer-portal.md) | Directory |
| `/projects` | [project-svc](../project-svc/customer-portal.md) | PM |
| `/tasks` | [task-svc](../task-svc/customer-portal.md) | Kanban |
| `/time` | [time-svc](../time-svc/customer-portal.md) | Attendance |
| `/billing` | [billing-svc](../billing-svc/customer-portal.md) | Subscription |
| `/search` | below | Global search |
| `/views`, `/dashboards` | [report-svc](../report-svc/customer-portal.md) | Saved views |
| `/insights` | [report-svc](../report-svc/customer-portal.md) | KPIs |
| `/dashboard/employee` | below | Employee home |

---

## 6. Search module

| Method | Path | Role | UI |
|--------|------|------|-----|
| GET | `/search?q=&type=all\|tasks\|projects&limit=` | all | Cmd+K palette |
| POST | `/search/reindex` | org_admin | Admin settings → "Rebuild search index" |

### Global search UI

```
┌─────────────────────────────────────┐
│ 🔍 Search tasks, projects...        │
├─────────────────────────────────────┤
│ Tasks                               │
│  PROJ-12 Fix login bug              │
│ Projects                            │
│  Mobile App Redesign                │
└─────────────────────────────────────┘
```

- Debounce 300ms on `q`
- Group by `type` from response
- Navigate: task → `/tasks/:id`, project → `/projects/:id`

After production deploy, org_admin runs reindex once.

---

## 7. Employee dashboard

| Method | Path | Role |
|--------|------|------|
| GET | `/dashboard/employee` | all |

**Page:** `/employee/dashboard`

Widgets to render from response (adapt to actual payload):
- My open tasks count
- Today's attendance status
- Upcoming meetings
- Unread notifications

---

## 8. Tenant subdomain

Host SPA on `{slug}.taskio.digital`. Gateway resolves org from `Host` header.

After login/register, **redirect** browser to `workspaceUrl` from API — do not stay on central login domain for authenticated app shell.

---

## 9. CORS & env

| Variable | Example |
|----------|---------|
| `VITE_API_BASE_URL` | `https://api.taskio.digital/v1` |
| `VITE_RWPTMS_WS_URL` | `wss://ws.taskio.digital` |

---

## 10. Checklist

- [ ] API client with refresh interceptor
- [ ] Envelope unwrap helper
- [ ] 403 entitlement → upgrade modal
- [ ] Global search (Cmd+K)
- [ ] Employee dashboard route
- [ ] Subdomain redirect after auth
- [ ] OpenAPI codegen from `/api/docs-json` (optional)

**Swagger:** `GET /api/docs` when gateway is running.
