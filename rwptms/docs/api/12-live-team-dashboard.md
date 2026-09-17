# Live Team Dashboard — API contract & frontend usage

This page describes the **REST and Socket.IO surface** used by the **Live Team Dashboard** (manager view): one aggregated dashboard endpoint, a teams list, session bootstrap via `/auth/me`, and optional realtime pushes. It matches how the portal is wired (`VITE_API_BASE_URL`, `VITE_WS_URL`), and maps those paths to this repo’s **API gateway** where they differ.

For shared wrappers (`IApiResponse`, errors, pagination), see [Common types](./00-common-types.md).

---

## Base URLs (frontend)

| Purpose | Env var | Notes |
|--------|---------|--------|
| REST | `VITE_API_BASE_URL` | Include API version if your gateway uses it, e.g. `https://api.example.com/v1`. All paths below are **appended** to this string (no trailing slash on the base). |
| Realtime | `VITE_WS_URL` | Socket.IO server URL (no path unless your deployment adds one). |

---

## Authentication

- **REST:** `Authorization: Bearer <access_token>` (same JWT as login/refresh).
- **Socket.IO:** pass the same token in the handshake, e.g. `auth: { token: accessToken }` (Bearer-style string without the `Bearer ` prefix unless your client library expects it—match what `ws-gateway` validates).

The dashboard page itself does not replace the shell: after login, the app loads the user/org context with **GET** `/auth/me` (see below).

---

## REST endpoints

### 1. GET `/teams` — team filter dropdown

**Portal path:** `{VITE_API_BASE_URL}/teams`  
**This gateway:** **`GET /v1/teams`** (see [Users / teams](./02-users.md))

**Query (gateway today):** optional pagination `page`, `limit` (see `PaginationDto`).

**Response:** `IApiResponse<Team[]>` or paginated shape depending on service; the UI expects a **list of teams** the manager can see for the “All teams” dropdown.

**Frontend example (fetch):**

```ts
const res = await fetch(`${import.meta.env.VITE_API_BASE_URL}/teams`, {
  headers: { Authorization: `Bearer ${accessToken}` },
});
const json = await res.json();
if (!json.success) throw new Error(json.error?.message);
const teams = json.data as Team[];
```

---

### 2. GET `/dashboard/manager` — full dashboard payload

**Portal path:** `{VITE_API_BASE_URL}/dashboard/manager`  
**This gateway (current):** **`GET /v1/reports/manager-dashboard`** (see [Reports](./08-reports.md))

If your portal uses `/dashboard/manager`, either:

- point `VITE_API_BASE_URL` at a **BFF** that proxies to `/v1/reports/manager-dashboard`, or  
- change the portal to call `/reports/manager-dashboard` under the same `/v1` base.

**Query params (target contract for the dashboard UI):**

| Param | Meaning |
|-------|---------|
| `teamId` | Optional. Omit or empty → all teams the manager may see; set → filter to one team. |

**Gateway `ReportQueryDto` also allows** `startDate`, `endDate`, `period`, `userId` for other report flows; the manager dashboard handler may not use all of them yet—prefer `teamId` for filtering when implemented end-to-end.

**Response `data` (target shape — `ManagerDashboardSummary`):**

```ts
interface ManagerDashboardSummary {
  teamId?: string;
  teamName?: string;
  onlineCount: number;
  activeCount: number;
  idleCount: number;
  onBreakCount: number;
  checkedOutCount: number;
  teamProductivityPct: number;
  topPerformers: { userId: string; name: string; productivityPct: number }[];
  employees: EmployeeLiveStatus[];
  alerts: KpiAlert[];
}
```

**Important — summary cards:** the Live Team Dashboard **does not** use `onlineCount` / `activeCount` / etc. for the five summary cards; it **recomputes** counts from `employees` using each row’s `status` (`active` | `idle` | `on_break` | `offline`, etc.). The backend should still return a **correct `employees` array**; aggregates are optional for other clients or future UI.

**`EmployeeLiveStatus` and `KpiAlert`:** define these in the frontend to match your `types/index.ts` (user, status, productivity, optional check-in/elapsed, optional current app/task, alert id/severity/message, etc.).

**Frontend example:**

```ts
const params = new URLSearchParams();
if (teamId) params.set('teamId', teamId);

const res = await fetch(
  `${import.meta.env.VITE_API_BASE_URL}/reports/manager-dashboard?${params}`,
  { headers: { Authorization: `Bearer ${accessToken}` } },
);
const json = await res.json();
if (!json.success) throw new Error(json.error?.message);
const dashboard = json.data as ManagerDashboardSummary;
```

**Polling:** if the WebSocket is disconnected, the UI may refetch this endpoint on an interval (e.g. every **30 seconds**). Implement backoff/retry as needed.

---

### 3. GET `/auth/me` — shell / user block

**Portal path:** `{VITE_API_BASE_URL}/auth/me`  
**This gateway:** **`GET /v1/auth/me`**

**Response:** `IApiResponse<{ user, organization, ... }>` (enriched user including e.g. `mfaEnabled`).

Not specific to the dashboard, but required for a working admin session after login.

---

## WebSocket (Socket.IO) — live updates

After the initial **GET** dashboard call, the page stays fresh if the server pushes:

| Event | Payload (conceptual) | Purpose |
|-------|----------------------|--------|
| `employee:status` | `EmployeeLiveStatus` (or a compatible delta) including `agentRunning`, `lastHeartbeatAt`, `checkedIn` | Live work status + whether the desktop agent is open |
| `employee:checkin` | `EmployeeLiveStatus` | User checked in |
| `employee:checkout` | `{ userId: string }` (minimum) | User checked out — keep `agentRunning` if the agent is still open |
| `kpi:alert` | `KpiAlert` | New sidebar alert (+ optional sound) |

**Connect (conceptual):**

```ts
import { io } from 'socket.io-client';

const socket = io(import.meta.env.VITE_WS_URL, {
  auth: { token: accessToken },
});

socket.on('employee:status', (payload: EmployeeLiveStatus) => {
  /* merge into local state by userId */
});
socket.on('employee:checkin', (payload: EmployeeLiveStatus) => { /* ... */ });
socket.on('employee:checkout', (payload: { userId: string }) => { /* ... */ });
socket.on('kpi:alert', (payload: KpiAlert) => { /* ... */ });
```

**Server-side notes (this repo):** `ws-gateway` authenticates via `handshake.auth.token`, joins rooms such as `org:{orgId}` and `manager:{userId}`, and emits the event names above from NATS-driven handlers. Payloads on the wire should be extended to match **`EmployeeLiveStatus` / `KpiAlert`** as the portal expects; until then, normalize in the client or align the emitters.

The gateway also emits **`ping`**; clients should respond with **`pong`** or the server may disconnect idle sockets (see `EventsGateway`).

---

## Minimal integration checklist (frontend)

1. Set `VITE_API_BASE_URL` to the gateway versioned root (e.g. `…/v1`).
2. On load: **GET** `/auth/me` with Bearer token.
3. For the page: **GET** `/teams` and **GET** `/reports/manager-dashboard` (or your BFF alias `/dashboard/manager`).
4. Optionally connect Socket.IO with the same token; subscribe to the four events.
5. On socket **disconnected**, poll **GET** `/reports/manager-dashboard` every ~30s (or your `refetchInterval`).

---

## Related docs

- [Common types](./00-common-types.md) — `IApiResponse`, errors  
- [Auth](./01-auth.md) — login, refresh, tokens  
- [Users](./02-users.md) — `/v1/teams`, users, org  
- [Reports](./08-reports.md) — `/v1/reports/manager-dashboard` and other report routes  
