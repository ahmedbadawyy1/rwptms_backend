# Agent — activity, idle/active time, apps, Chrome tabs, live admin view

This document describes **what the desktop agent must implement**, which **REST endpoints** to call, how **active vs idle time** should be calculated professionally, and how **managers/admins** see live data. It matches the current gateway + `agent-svc` + `time-svc` + `report-svc` behavior.

For auth, session startup, and screenshots, see also [Agent API](./06-agent.md), [Flutter session startup](./15-agent-flutter-session-startup.md), and [Screenshots — Agent & portal](./13-screenshots-agent-and-portal.md).

---

## 1. Architecture (who computes what)

| Responsibility | Owner | Notes |
|----------------|--------|--------|
| Raw input (foreground app, window title, keyboard/mouse idle) | **Agent (OS)** | Uses OS APIs / hooks. |
| **Active vs idle** segments with durations | **Agent** | Classifies each interval, then sends via `activity/batch`. |
| Persisting activity rows + categories | **Backend (`agent-svc`)** | Inserts `activity_logs`; classifier may set `appCategory`. |
| **Productivity score**, org/team rollups, report PDFs | **Backend (`report-svc`)** | Built from stored data over time ranges — **the agent does not POST a “score”.** |
| **Today’s** work totals (hours, active/idle seconds) for the **logged-in user** | **`GET /v1/time/summary/today`** | Uses `time-svc` + activity where wired. |
| **Live** “who is active / what app” for managers | **Heartbeats** + optional **Socket.IO** + **polling** | See §7. |

**Professional rule:** the agent sends **truthful, timestamped segments** (`active` | `idle`, `appName`, optional `windowTitle`, `durationSecs`). The server aggregates; dashboards and reports read aggregates.

---

## 2. Endpoints the agent must use (summary)

All agent routes use base path **`/v1/agent`** and **`Authorization: Bearer <access_token>`** (same user JWT as the portal unless you use a dedicated agent token — match your `AgentJwtGuard` setup).

| Purpose | Method | Path |
|---------|--------|------|
| Register installation | `POST` | `/v1/agent/register` |
| Policy & intervals (idle threshold, screenshots, etc.) | `GET` | `/v1/agent/config` |
| Align with server session after restart | `POST` | `/v1/agent/session/sync` |
| **Main payload: app usage + active/idle segments** | `POST` | `/v1/agent/activity/batch` |
| **Near–real-time “live” line for admins** | `POST` | `/v1/agent/activity/heartbeat` |
| Work session boundaries | `POST` | `/v1/time/checkin`, `/v1/time/checkout` |
| Optional: today summary for UI | `GET` | `/v1/time/summary/today?timezone=...` |
| Optional: validate session | `GET` | `/v1/time/session/validate` |
| Screenshots | `POST` | `/v1/screenshots/upload` (multipart) |

**Throttle:** `activity/batch` is throttled on the gateway (e.g. ~30/min per client) — batch sensibly (e.g. every 1–5 minutes or on focus change), not every second as separate HTTP calls.

---

## 3. `POST /v1/agent/activity/batch` — apps, Chrome tabs, session

### Request body (conceptual)

```json
{
  "workSessionId": "<uuid from check-in / session sync>",
  "agentTimestamp": "2026-03-27T12:00:00.000Z",
  "records": [
    {
      "appName": "Google Chrome",
      "windowTitle": "GitHub - myorg/repo — Google Chrome",
      "activeTabUrl": "https://github.com/myorg/repo/pull/1",
      "activityType": "active",
      "startedAt": "2026-03-27T11:59:00.000Z",
      "endedAt": "2026-03-27T12:00:00.000Z",
      "durationSecs": 60,
      "sequenceNumber": 1,
      "signature": "<optional HMAC if enabled>"
    }
  ]
}
```

### Fields

- **`workSessionId`** (required): Must match the **current** open work session on the server. Obtain from `POST /v1/time/checkin` response (`id`) or `POST /v1/agent/session/sync` / `GET /v1/time/session/validate`.
- **`appName`**: Foreground application name (e.g. `Google Chrome`, `Visual Studio Code`).
- **`windowTitle`**: **Use this for browser tab / document context.** For Chrome, put the **full window title** (usually includes page/tab title). The backend stores and may sanitize it.
- **`activeTabUrl`** (optional): When the agent can read the **current tab URL** (e.g. macOS AppleScript for Safari/Chrome), send it here (max 2048 chars). Persisted on `activity_logs.active_tab_url` and returned on manager **`GET /v1/activity`**. Sanitized server-side (dangerous schemes stripped).
- **`activityType`**: `"active"` | `"idle"` (per your entity enums).
- **`startedAt` / `endedAt`**: ISO 8601 UTC recommended.
- **`durationSecs`**: Should equal the segment length; if omitted, server may derive from `endedAt - startedAt`.
- **`signature`**: If your org enables signing, follow the canonical string documented in [Agent API](./06-agent.md).

### Server behavior (important)

- Validates **active session** via `time.validate_session` — user must be **checked in**.
- Persists rows to **`activity_logs`** with `work_session_id`, `app_name`, `window_title`, optional **`active_tab_url`**, `activity_type`, `duration_secs`, etc.
- After insert, server computes **session metrics** (sum of `duration_secs` by `activity_type` for that `workSessionId`) and emits an internal **`session.metrics.update`** event (for subscribers).

The agent **does not** call `GET_SESSION_METRICS` over HTTP today; metrics are derived inside the service after batches. For **local** UI you can mirror the same formula (§5).

---

## 4. `POST /v1/agent/activity/heartbeat` — live line for admin

### Request body

```json
{
  "currentApp": "Google Chrome",
  "activityType": "active",
  "orgId": "<jwt org id>",
  "workSessionId": "<optional uuid>",
  "activeTabUrl": "https://example.com/path"
}
```

- **`activeTabUrl`** (optional): Current browser tab URL for live dashboards; stored in the Redis heartbeat JSON. **`GET /v1/reports/manager-dashboard`** returns **`activeTabUrl`** per employee when present.

### Server behavior

- Writes a short-lived Redis key `heartbeat:<userId>` (TTL ~60s). `currentApp` and `workSessionId` are optional so the agent can ping while logged in but not checked in.
- Updates `agent_installations.last_seen_at`.
- Emits **`employee.status`** with `{ userId, orgId, status, currentApp, agentRunning: true, lastHeartbeatAt }` for realtime consumers (managers joined on Socket.IO — see §7).

Use heartbeats on a fixed interval (e.g. **30–60 seconds**) while the agent is logged in. This is what makes the **live** dashboard feel current; batches carry **historical accuracy**.

### `POST /v1/agent/presence/offline`

Call on quit / logout. Clears the Redis heartbeat, emits `employee.status` with `agentRunning: false`, and `agent.stopped` (time-svc auto-checkouts when the org setting is on).

---

## 5. How to calculate active vs idle time (professional)

### 5.1 Inputs

1. **`idleThresholdMins`** (and related policy) from **`GET /v1/agent/config`** — defines how long without keyboard/mouse before the user counts as **idle**.
2. OS signals:
   - Foreground window / process (`appName`, `windowTitle`).
   - Last input time (keyboard/mouse) or platform-specific idle detection.

### 5.2 Algorithm (recommended)

1. On a timer (e.g. every **1–5 s** internally), read foreground app + last input age.
2. If **last input age ≥ idle threshold** → state = **idle**; else → **active** (foreground work).
3. **Segment:** when state or foreground app changes, **close** the previous segment with `endedAt` and `durationSecs`, **open** a new segment with `startedAt`.
4. Periodically (e.g. every **1–5 min** or when segment closes), **flush** segments in **`POST /v1/agent/activity/batch`** (respect gateway throttle).

### 5.3 Consistency

- Use **one clock**: prefer **UTC ISO** strings for `startedAt`/`endedAt`.
- Ensure **`durationSecs`** matches `endedAt - startedAt` (± rounding).
- Do not double-count: segments should be **non-overlapping** and ordered by time.

### 5.4 “Score” and productivity

- **Do not** invent a productivity percentage on the agent unless it is purely **local UI**.
- **Authoritative** productivity / KPIs for the org come from **`report-svc`** (e.g. `GET /v1/reports/me` for the employee, `GET /v1/reports/user/:userId` or timelines for managers) after data exists in DB.

---

## 6. Time API vs agent API

| Need | Endpoint |
|------|----------|
| Start/stop paid work day | `POST /v1/time/checkin` (optional JSON body `{ "timezone": "America/New_York" }` for calendar `work_sessions.date`), `POST /v1/time/checkout` |
| Am I checked in? | `GET /v1/time/session/validate` |
| Today totals (user) | `GET /v1/time/summary/today?timezone=...` |
| Detailed session timeline | `GET /v1/time/timeline?workSessionId=...` or `date=YYYY-MM-DD` |

Activity **segments** for productivity analytics still go through **`/v1/agent/activity/batch`**.

---

## 7. What admins use to see “live” and saved data

### 7.1 Saved / historical (HTTP)

Managers / org admins (not the agent):

| Purpose | Endpoint |
|---------|----------|
| Today’s buckets (by hour, from stored logs) | `GET /v1/activity/:userId/today` |
| Paginated logs | `GET /v1/activity?userId=...&startDate=...` |
| App breakdown | `GET /v1/activity/:userId/apps?startDate=...&endDate=...` |
| Report timeline / productivity | `GET /v1/reports/timeline/:userId`, `GET /v1/reports/apps/:userId`, `GET /v1/reports/manager-dashboard` |

### 7.2 Near–real-time

- **Agent:** `POST /v1/agent/activity/heartbeat` on an interval.
- **Admin UI:** connect **Socket.IO** to `ws-gateway` (see [06-agent.md](./06-agent.md) WebSocket section), authenticate with JWT, listen for **`employee.status`** (payload includes `currentApp`, `status`).
- **Fallback:** poll `GET /v1/reports/manager-dashboard` or `GET /v1/activity/:userId/today` every **30–60 s**.

---

## 8. Chrome and “tabs”

- Put **tab or page title** into **`windowTitle`** on each **`activity/batch`** record.
- When the agent can read the **URL** (e.g. AppleScript on macOS), also send **`activeTabUrl`** on each batch record; it is stored and shown on **`GET /v1/activity`** for admins.
- For heartbeat, optional **`activeTabUrl`** updates the live line (`manager-dashboard` **activeTabUrl** field) without waiting for the next batch.

---

## 9. Minimal integration checklist (agent)

1. Login → store tokens; refresh as needed.
2. `GET /v1/agent/config` → read `idleThresholdMins`, screenshot settings.
3. `POST /v1/time/checkin` → store **`workSessionId`** from response.
4. Start local tracker: foreground + idle → build **segments**.
5. On interval or buffer full → `POST /v1/agent/activity/batch` with `workSessionId` + `records`.
6. Every 30–60 s while checked in → `POST /v1/agent/activity/heartbeat`.
7. If policy allows → `POST /v1/screenshots/upload` per interval.
8. On app resume → `POST /v1/agent/session/sync` or `GET /v1/time/session/validate` before uploading.

---

## 10. Related docs

- [Agent API](./06-agent.md) — batch, heartbeat, signing, WebSocket
- [Time API](./05-time.md) — check-in, summary, timeline
- [Reports](./08-reports.md) — productivity, timelines (manager)
- [Live Team Dashboard](./12-live-team-dashboard.md) — manager dashboard + sockets
- [Screenshots — Agent & portal](./13-screenshots-agent-and-portal.md)
