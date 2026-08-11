# Agent API — Request & Response Models

Base path: **`/v1/agent`**. **Auth:** Bearer (same JWT as user; agent identifies as user).

---

## Admin: see agent status and live activity

**Roles:** manager or org_admin (activity); org_admin only (agent list).

| Purpose | Method | Endpoint | Description |
|--------|--------|----------|-------------|
| **List agents (is it working?)** | GET | `/v1/admin/agents` | List all agent installations for the org. Shows registered agents (hostname, version, user, last heartbeat, etc.). **Role:** org_admin. |
| **Live activity today** | GET | `/v1/activity/:userId/today` | Today’s activity for one employee (by hour). Use to see “live” agent activity. **Role:** manager or org_admin. |
| **Activity logs (history)** | GET | `/v1/activity` | Paginated activity. Query: `userId`, `startDate`, `endDate`, `appName`, `category`, `page`, `limit`. **Role:** manager or org_admin. |
| **App usage for user** | GET | `/v1/activity/:userId/apps` | App usage breakdown for a user. Query: `startDate`, `endDate`. **Role:** manager or org_admin. |

- **Agent list:** `GET /v1/admin/agents` — confirms which agents are registered and (if the backend exposes it) last-seen/heartbeat so you can see if the agent is “alive”.
- **Live activity:** `GET /v1/activity/:userId/today` — returns today’s activity for that user (data the agent sent). Poll this (e.g. every 30–60s) for a “live” view.
- **Reports** (see 08-reports.md): `GET /v1/reports/timeline/:userId?date=`, `GET /v1/reports/apps/:userId` also expose activity/timeline for admins.

---

## POST /v1/agent/register

**Request body:** `{ hostname?: string; agentVersion?: string; signingKeyHash?: string }`

**Response:** `IApiResponse<{ installationId: string; config?: object }>`

---

## GET /v1/agent/config

**Response:** `IApiResponse<AgentConfig>`  
e.g. `{ screenshotIntervalMins, idleThresholdMins, trackWindowTitles, ... }`

---

## Screenshots (capture upload)

After taking a screenshot, upload it with **`POST /v1/screenshots/upload`** (multipart field **`screenshot`**). Requires an **active check-in** and org screenshots enabled. Full flow, errors, and portal display are documented in **[Screenshots — Agent & portal](./13-screenshots-agent-and-portal.md)**.

**After login (Flutter agent):** before showing “Check in”, derive whether the user already has an **active work session** and switch the UI to “Check out” when needed. See **[Flutter agent session startup](./15-agent-flutter-session-startup.md)**.

---

## POST /v1/agent/session/sync

**Request body:** `{ sessionId?: string; checkInAt?: string; ... }` (reconcile with server).

**Response:** `IApiResponse<{ sessionId: string; workSession?: object }>`

---

## POST /v1/agent/activity/batch

**Request body:** `ActivityBatchRequest`

```ts
{
  workSessionId: string;
  agentTimestamp?: string; // ISO datetime from agent clock
  records: Array<{
    appName: string;
    activityType: 'active' | 'idle';
    startedAt: string;      // ISO datetime
    endedAt?: string;       // ISO datetime
    windowTitle?: string;
    durationSecs?: number;
    sequenceNumber?: number;
    signature?: string;     // HMAC sha256 hex
  }>;
}
```

**Response:** `IApiResponse<{ accepted: number; rejected: number; errors?: string[] }>`

### Flutter signed payload example

```json
{
  "workSessionId": "9a27bdb4-7062-49db-9274-b9097b18c643",
  "agentTimestamp": "2026-03-14T21:18:05.000Z",
  "records": [
    {
      "appName": "Visual Studio Code",
      "windowTitle": "rwptms - agent-svc.controller.ts",
      "activityType": "active",
      "startedAt": "2026-03-14T21:17:55.000Z",
      "endedAt": "2026-03-14T21:18:00.000Z",
      "durationSecs": 5,
      "sequenceNumber": 101,
      "signature": "f3b8b7f10f8ad8a3b7c9a1d7f4f2e8d3f9a4b6c7d8e9f0a1b2c3d4e5f6071829"
    },
    {
      "appName": "Slack",
      "activityType": "idle",
      "startedAt": "2026-03-14T21:18:00.000Z",
      "endedAt": "2026-03-14T21:18:05.000Z",
      "durationSecs": 5,
      "sequenceNumber": 102,
      "signature": "3d1f9a7be5c0d42d9fa87fce1e44be4d6aef03be80f24c9f8b5db4f3f42ab7d0"
    }
  ]
}
```

The signature must match the canonical payload:
`userId|workSessionId|appName|activityType|startedAt|endedAtOrNull|durationOrNull|sequenceNumber`

---

## POST /v1/agent/heartbeat

**Request body:** `HeartbeatRequest`

```ts
{
  currentApp: string;
  activityType: 'active' | 'idle';
  orgId: string;
  workSessionId?: string;
}
```

**Response:** `IApiResponse<{ ok: boolean }>`

`currentApp` and `workSessionId` are optional so the agent can send a presence ping while logged in but not checked in.

## POST /v1/agent/presence/offline

Marks the desktop agent as stopped: clears the Redis heartbeat, updates `last_seen_at`, and emits `employee.status` (`agentRunning: false`) plus `agent.stopped`. Call on quit, logout, or process exit.

**Response:** `IApiResponse<{ ok: boolean; agentRunning: false }>`

---

## Real-time: connect to WebSocket (Socket.io)

The backend uses **Socket.io**, not raw WebSocket. The agent should use a **Socket.io client** (e.g. Dart: `socket_io_client`), not a raw `WebSocket` instance.

### 1. Base URL

- **Default:** `http://127.0.0.1:3011` or `ws://127.0.0.1:3011` (ws-gateway port **3011**).
- **Env:** `RWPTMS_WS_URL` — use the same host/port as the running ws-gateway.
- **No path:** The server uses default namespace `/`. Socket.io uses path `/socket.io` internally; the client library adds it. Do **not** add `/ws` unless the server is configured for it (this one is not).

### 2. Connect (pseudocode)

```text
Socket.io client connect to: RWPTMS_WS_URL (e.g. http://127.0.0.1:3011)
Extra options:
  - auth: { token: "<access_token>" }   // JWT from login (required)
  - transports: ["websocket"]           // optional, skip polling
```

- **Auth:** Pass the JWT in the handshake: `auth: { token: accessToken }`. The server validates it and disconnects with `error` event if invalid.
- **Transports:** Prefer `["websocket"]` to avoid polling; server supports both.

### 3. URL format

- **Socket.io** accepts both `http://` and `ws://` in many clients; the library upgrades to WebSocket. Use **http** if the client expects a “server URL”, or **ws** if it expects a WebSocket URL. This server listens on HTTP and upgrades; `http://127.0.0.1:3011` is the canonical base.

### 4. Events to handle

| Event | When |
|-------|------|
| `ping` | Server ping → reply with `emit('pong')` within ~10s or you are disconnected. |
| `error` | Payload `{ code: 'UNAUTHORIZED' }` etc. → disconnect / re-auth. |
| `task:assigned` | A task was assigned to this user. |
| `notification:new` | New in-app notification. |
| `report:export_ready` | Report export is ready. |
| `policy:updated` | Policy/config updated. |
| `employee:checkin` / `employee:checkout` / `employee:status` | Team presence updates. |
| `task:status_changed` / `task:comment_added` | Task updates. |
| `kpi:alert` | KPI alert. |

### 5. Summary for agent

- **URL:** `RWPTMS_WS_URL` default `http://127.0.0.1:3011` (or `ws://127.0.0.1:3011` if your Socket.io client expects `ws`).
- **Path:** None; do not append `/ws`.
- **Auth:** `auth: { token: "<access_token>" }` in the Socket.io connect options.
- **Ping/pong:** Listen for `ping`, respond with `pong`.
