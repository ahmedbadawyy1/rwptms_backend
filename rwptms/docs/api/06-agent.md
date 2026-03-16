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

**Request body:** `{ hostname?: string; agentVersion?: string }`

**Response:** `IApiResponse<{ installationId: string; config?: object }>`

---

## GET /v1/agent/config

**Response:** `IApiResponse<AgentConfig>`  
e.g. `{ screenshotIntervalMins, idleThresholdMins, trackWindowTitles, ... }`

---

## POST /v1/agent/session/sync

**Request body:** `{ sessionId?: string; checkInAt?: string; ... }` (reconcile with server).

**Response:** `IApiResponse<{ sessionId: string; workSession?: object }>`

---

## POST /v1/agent/activity/batch

**Request body:** `ActivityBatchRequest`

```ts
{
  sessionId: string;
  activities: Array<{
    timestamp: string;
    appName: string;
    windowTitle?: string;
    category?: string;
    durationSeconds?: number;
  }>;
}
```

**Response:** `IApiResponse<{ received: number }>`

---

## POST /v1/agent/heartbeat

**Request body:** `HeartbeatRequest`

```ts
{
  sessionId: string;
  status?: string;
  currentApp?: string;
  windowTitle?: string;
}
```

**Response:** `IApiResponse<{ ok: boolean }>`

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
