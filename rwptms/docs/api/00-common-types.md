# Common API Types (use in frontend / Cursor)

All endpoints are under **base URL** `http://localhost:3000` with prefix **`/v1`**.  
Protected routes require header: `Authorization: Bearer <access_token>`.

---

## Success response (all 2xx)

Every successful response is wrapped as:

```ts
interface IApiResponse<T> {
  success: true;
  data: T;           // endpoint-specific payload
  meta?: IPaginationMeta;  // present for list endpoints
  request_id?: string;    // for tracing
}

interface IPaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}
```

Use a generic type for `data` in your frontend, e.g. `IApiResponse<LoginResponse>`.

---

## Error response (4xx / 5xx)

```ts
interface ErrorResponseDto {
  success: false;
  error: {
    code: string;      // e.g. 'UNAUTHORIZED', 'VALIDATION_ERROR', 'NOT_FOUND'
    message: string;
    details?: Record<string, unknown>;
    request_id?: string;
  };
}
```

---

## Pagination query (list endpoints)

For list endpoints that accept pagination:

```ts
interface PaginationQuery {
  page?: number;   // default 1
  limit?: number;  // default 25, max 100
}
```

---

## TypeScript types for frontend / Cursor

All request types and common response shapes are in **`docs/api/frontend-types.ts`**. You can copy that file into your frontend repo or reference it from Cursor when calling APIs.

---

## File references (request/response per domain)

| Domain | Doc | Description |
|--------|-----|-------------|
| [Auth](./01-auth.md) | Login, register, refresh, MFA, invite accept |
| [Users](./02-users.md) | Me, org, users list, invite, teams |
| [Projects](./03-projects.md) | CRUD projects, members, Kanban columns |
| [Tasks](./04-tasks.md) | CRUD tasks, status, comments, dependencies, attachments |
| [Time](./05-time.md) | Checkin/checkout, breaks, task timers, timeline |
| [Agent](./06-agent.md) | Agent register, config, activity batch, heartbeat |
| [Screenshots](./07-screenshots.md) | Upload, list, get, delete |
| [Reports](./08-reports.md) | My report, user/team/org reports, exports |
| [Notifications](./09-notifications.md) | List, read, preferences, webhooks |
| [Admin](./10-admin.md) | Policy, audit logs, agent installations |
| [Super Admin](./11-super-admin.md) | Orgs list, org plan, system stats, agent versions |
| [Live Team Dashboard](./12-live-team-dashboard.md) | Manager dashboard REST + Socket.IO contract, portal ↔ gateway mapping |
| [Screenshots agent & portal](./13-screenshots-agent-and-portal.md) | Agent upload flow; admin/employee list & display (signed URLs) |
| [Work Session portal](./14-work-session-portal.md) | Work Session page: sessions, check-in/out, breaks, summary, timeline |
| [Flutter agent session startup](./15-agent-flutter-session-startup.md) | After login: derive active session and show Check in vs Check out |
| [Employee dashboard portal](./19-employee-dashboard-portal.md) | `GET /dashboard/employee`, tasks/notifications wiring for employee home |
