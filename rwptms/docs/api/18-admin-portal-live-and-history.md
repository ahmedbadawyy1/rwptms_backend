# Admin / Manager portal — live “who is active” and user activity history

This guide is for **frontend developers** building **admin and manager** views: which **REST** and **WebSocket** APIs to call, how to combine them for **live** status, and how to load **historical** activity for one user or the whole org.

**Roles:** Most endpoints below require **manager**, **org_admin**, or **super_admin** (see each section). **Employees** cannot call manager activity APIs.

Shared conventions: [Common types](./00-common-types.md), [Auth](./01-auth.md), [Users](./02-users.md).

---

## Base URLs

| Purpose | Typical env | Notes |
|---------|-------------|--------|
| REST | `VITE_API_BASE_URL` | Should include `/v1` if your gateway is versioned, e.g. `https://api.example.com/v1`. |
| Socket.IO | `VITE_WS_URL` | `ws-gateway` — used for realtime pushes. |

**Auth:** `Authorization: Bearer <access_token>` on every REST call.

---

## Part A — See “all active users” live (org / team)

Use a **combined** approach: **one aggregated REST call** for the full picture, plus **Socket.IO** for pushes, with **polling** as fallback.

### A1. Aggregated live dashboard (recommended primary)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/reports/manager-dashboard` | manager, org_admin, super_admin |

**Query params (common):**

| Param | Meaning |
|-------|---------|
| `teamId` | Optional. Omit → all teams the manager may see; set → one team. |
| `startDate`, `endDate`, `period` | Optional; supported by DTO — use if your UI filters by date range. |

**Response:** Use `data.employees` as the main list. Each row should carry **live-oriented fields** your UI expects (e.g. `userId`, `name`, `status` such as `active` \| `idle` \| `on_break` \| `offline`, optional `currentApp`, productivity, check-in time). Recompute summary card counts from `employees[]` if needed (see [Live Team Dashboard](./12-live-team-dashboard.md)).

**When to refresh:** On load, on team filter change, and **every 30–60 seconds** if WebSocket is disconnected or as a safety net.

---

### A2. Teams filter (dropdown)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/teams` | Typically all authenticated org users; managers use it for filters |

---

### A3. Realtime updates (Socket.IO)

Connect to **`VITE_WS_URL`** with Socket.IO. Handshake:

```ts
const socket = io(import.meta.env.VITE_WS_URL, {
  auth: { token: accessToken },
});
```

**Events to subscribe to (manager/admin):**

| Event | Purpose |
|-------|---------|
| `employee:status` | Payload includes `userId`, `status`, `currentApp` (and related fields) — **merge into local state** by `userId`. |
| `employee:checkin` | User checked in — refresh or merge row. |
| `employee:checkout` | User checked out — mark offline. |
| `kpi:alert` | Optional sidebar alerts. |
| `ping` | Reply with `pong` (server may disconnect idle clients). |

**Who receives pushes:** After auth, the server joins rooms such as `org:{orgId}` and `manager:{userId}` for eligible roles. Match your `ws-gateway` behavior.

**Fallback:** If the socket is not connected, rely on **polling** `GET /v1/reports/manager-dashboard` on the same interval.

---

### A4. Optional: list registered agents (org admin)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/admin/agents` | org_admin |

Useful for “is the desktop agent installed / heartbeat?” — not a substitute for productivity, but operational visibility.

---

## Part B — Live status for one selected employee

When the UI focuses on **one user** (e.g. Activity Monitor), use:

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/activity/:userId/today` | manager, org_admin, super_admin |

Returns **today’s** activity for that user (typically grouped by hour / buckets — exact shape depends on `agent-svc`). Poll **every 30–60 seconds** for a “live” feel, or after Socket events for that user if you filter client-side.

**Note:** The **agent** sends heartbeats to the backend; the **portal does not** call heartbeat. Live line for admins is a combination of **this endpoint** + **dashboard** + **WebSocket** `employee:status`.

---

## Part C — History: full activity trail and “all active” segments for a user

“History” usually means **past days**, **per-app totals**, and **raw-ish logs**. Use these together:

### C1. Paginated activity logs (detailed rows)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/activity` | manager, org_admin, super_admin |

**Query params:**

| Param | Meaning |
|-------|---------|
| `userId` | Target employee UUID (required for “this user only”). |
| `startDate`, `endDate` | Filter `started_at` (ISO date strings as supported by backend). |
| `appName`, `category` | Optional filters. |
| `page`, `limit` | Pagination. |

Use this for a **table** of segments/events (app switches, active/idle rows) when you need **list detail**.

---

### C2. Full-day timeline (reporting view)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/reports/timeline/:userId` | manager, org_admin, super_admin |

**Query:** `date=YYYY-MM-DD` (see [Reports](./08-reports.md)).

Good for **hourly / day** visualization of activity vs idle.

---

### C3. App usage breakdown (which apps, how long)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/activity/:userId/apps` | manager, org_admin, super_admin |

**Query:** `startDate`, `endDate` (typically `YYYY-MM-DD`).

Alternative report route with similar intent:

| Method | Path |
|--------|------|
| `GET` | `/v1/reports/apps/:userId` |

---

### C4. Work sessions (check-in / check-out context)

| Method | Path | Roles |
|--------|------|--------|
| `GET` | `/v1/time/sessions` | Bearer (manager/org_admin as enforced by gateway) |

**Query:** `userId`, `startDate`, `endDate`, `page`, `limit`.

Use to show **session boundaries** (when the user was checked in) alongside activity logs.

---

### C5. User list for pickers

| Method | Path |
|--------|------|
| `GET` | `/v1/users?role=employee&page=1&limit=100` |

Optional: `search`, `teamId`, `status`.

---

## Part D — Shell / context (every admin page)

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/auth/me` | Current user, org, role — after login. |
| `GET` | `/v1/organizations/me` | Org settings if needed. |

---

## Recommended page flows

### Live overview (“who is working now”)

1. On load: `GET /v1/auth/me` → `GET /v1/reports/manager-dashboard` (optional `GET /v1/teams` for filter).
2. Connect Socket.IO → listen for `employee:status`, `employee:checkin`, `employee:checkout`.
3. Every **30–60 s**: refetch `manager-dashboard` if socket is down or as backup.
4. Optional: `GET /v1/admin/agents` on an admin-only “Agents” page.

### Employee drill-down (live + history)

1. Pick user from `GET /v1/users?...`.
2. **Live today:** `GET /v1/activity/:userId/today` on interval + merge `employee:status` from socket when `payload.userId` matches.
3. **History:**  
   - Summary charts: `GET /v1/reports/timeline/:userId?date=...`, `GET /v1/activity/:userId/apps?startDate=...&endDate=...`.  
   - Raw table: `GET /v1/activity?userId=...&startDate=...&endDate=...&page=...`.  
   - Sessions: `GET /v1/time/sessions?userId=...&startDate=...&endDate=...`.

---

## Error handling

- `401` — refresh token or redirect to login.
- `403` — user role cannot access manager endpoints.
- `404` — user not in org or unknown id.
- Prefer showing `error.code` / `error.message` from `IApiResponse` when `success: false`.

---

## Related docs

- [Live Team Dashboard](./12-live-team-dashboard.md) — dashboard + WebSocket contract
- [Activity Monitor (frontend)](./16-activity-monitor-frontend.md) — per-employee panels
- [Reports](./08-reports.md) — timelines, apps, manager dashboard
- [Agent API](./06-agent.md) — what the desktop agent sends (for understanding data source)
- [Agent activity integration](./17-agent-activity-productivity-integration.md) — how live data is produced
