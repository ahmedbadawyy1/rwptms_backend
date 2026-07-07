# API Request & Response Guide (Frontend)

How every frontend app should call the Taskio gateway and parse responses.

**Live contract:** `GET http://localhost:3000/api/docs-json` (OpenAPI)  
**TypeScript types:** [docs/api/frontend-types.ts](../api/frontend-types.ts)

---

## 1. Base URLs

| Portal | Base URL | Auth header |
|--------|----------|-------------|
| Customer workspace | `https://api.taskio.digital/v1` | Workspace JWT (`aud: workspace`) |
| Platform admin | `https://api.taskio.digital/v1/platform` | Platform JWT (`aud: platform`) |
| Public (pricing) | `https://api.taskio.digital/v1` | None |

---

## 2. Headers

```http
Content-Type: application/json
Authorization: Bearer <access_token>    # protected routes only
```

Optional: pass through `requestId` from responses when reporting bugs.

---

## 3. Success envelope (all 2xx)

```typescript
interface IApiResponse<T> {
  success: true;
  data: T;
  meta?: {
    page?: number;
    limit?: number;
    perPage?: number;
    total?: number;
    totalPages?: number;
    hasNext?: boolean;
    hasPrev?: boolean;
  };
  request_id?: string;  // snake_case from server
  requestId?: string;   // some clients normalize to camelCase
}
```

### Frontend unwrap

```typescript
function unwrap<T>(axiosResponse: { data: IApiResponse<T> }): T {
  return axiosResponse.data.data;
}

// Paginated list — data may be { items, total, page, limit } inside data
function unwrapList<T>(res: { data: IApiResponse<{ items: T[]; total: number; page: number; limit: number }> }) {
  return res.data.data;
}
```

**Note:** Some list endpoints return `items` inside `data`; others return a bare array in `data`. Always check Swagger for the specific endpoint.

---

## 4. Error envelope (4xx / 5xx)

```typescript
interface IApiErrorResponse {
  success: false;
  error: {
    code: string;       // machine-readable
    message: string;    // show to user
    details?: Record<string, unknown>;  // validation field errors
    request_id?: string;
  };
}
```

### Common `error.code` values

| Code | HTTP | Frontend action |
|------|------|-----------------|
| `UNAUTHORIZED` | 401 | Refresh token or redirect login |
| `FORBIDDEN` | 403 | "No permission" page |
| `FEATURE_NOT_ENTITLED` | 403 | Upgrade modal |
| `VALIDATION_ERROR` | 400/422 | Show field errors from `details` |
| `NOT_FOUND` | 404 | Empty state |
| `CONFLICT` | 409 | Show conflict message |
| `PROVISION_FAILED` | 500 | Retry + support (platform provision) |
| `ACCOUNT_SUSPENDED` | 403 | Block login |

```typescript
import axios from 'axios';

export function getErrorMessage(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const body = err.response?.data as IApiErrorResponse | undefined;
    return body?.error?.message ?? err.message;
  }
  return 'Something went wrong';
}

export function getErrorCode(err: unknown): string | undefined {
  if (axios.isAxiosError(err)) {
    return (err.response?.data as IApiErrorResponse)?.error?.code;
  }
  return undefined;
}
```

---

## 5. Auth token shapes

### Workspace JWT (customer portal)

Decode client-side for UI only — never trust for security.

```typescript
interface WorkspaceJwt {
  sub: string;          // userId
  aud: 'workspace';
  org: string;          // orgId
  role: 'org_admin' | 'manager' | 'employee';
  orgPlan?: string;
  subscriptionStatus?: string;
  entitlements?: string[];
  exp: number;
}
```

### Platform JWT (admin portal)

```typescript
interface PlatformJwt {
  sub: string;          // operatorId
  aud: 'platform';
  role: 'platform_admin' | 'platform_support';
  exp: number;
}
```

---

## 6. API reference index

Endpoint contracts are documented **per backend app** under
**[api-reference/](./api-reference/)** — one file per service:

| Customer plane | Platform / shared |
|----------------|-------------------|
| [auth-svc](./api-reference/auth-svc.md) · [user-svc](./api-reference/user-svc.md) | [platform-svc](./api-reference/platform-svc.md) |
| [project-svc](./api-reference/project-svc.md) · [task-svc](./api-reference/task-svc.md) | [billing-svc](./api-reference/billing-svc.md) |
| [time-svc](./api-reference/time-svc.md) · [agent-svc](./api-reference/agent-svc.md) | [support-svc](./api-reference/support-svc.md) |
| [screenshot-svc](./api-reference/screenshot-svc.md) · [report-svc](./api-reference/report-svc.md) | [compliance-svc](./api-reference/compliance-svc.md) |
| [notif-svc](./api-reference/notif-svc.md) · [comm-svc](./api-reference/comm-svc.md) | [admin-svc](./api-reference/admin-svc.md) |
| [notion-svc](./api-reference/notion-svc.md) · [meeting-svc](./api-reference/meeting-svc.md) | [ws-gateway](./api-reference/ws-gateway.md) · [search](./api-reference/search.md) |

**Whole platform plane in one file:** [api-reference/platform-admin-api.md](./api-reference/platform-admin-api.md)

### Legacy per-domain docs (still valid)

[docs/api/](../api/) — detailed models for Auth, Users, Projects, Tasks, Time, etc.

---

## 7. Pagination pattern

**Query:**

```
GET /resource?page=1&limit=20&search=...
```

**Response `data` (typical):**

```json
{
  "items": [ ... ],
  "total": 142,
  "page": 1,
  "limit": 20
}
```

**React Query example:**

```typescript
const { data } = useQuery({
  queryKey: ['tenants', page, search],
  queryFn: () => platformApi.get('/tenants', { params: { page, limit: 20, search } }).then(unwrapList),
});
```

---

## 8. Idempotency & side effects

| Action | Safe to retry? |
|--------|----------------|
| GET | Yes |
| POST login | Yes (with backoff) |
| POST provision tenant | **No** — check result first |
| POST checkout | **No** — use new session |
| PATCH status | Yes with same body |

---

## 9. Related docs

- [00-ARCHITECTURE-ROLES-AND-AUTH.md](./00-ARCHITECTURE-ROLES-AND-AUTH.md)
- [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](./03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md)
- [apps/README.md](./apps/README.md)
