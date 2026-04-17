# Flutter Agent Integration (Minimal Contract)

This guide explains what a Flutter desktop/mobile agent must send to the backend, which APIs to call, and how to handle responses safely.

## Base And Auth

- Base URL: `https://api.taskio.digital/v1/agent`
- Auth header for every request:
  - `Authorization: Bearer <access_token>`
- Content type:
  - `Content-Type: application/json`

## WebSocket APIs (Realtime)

For realtime updates (status, notifications, channels, voice, reports), connect to Socket.IO WS gateway:

- WS URL: `wss://api.taskio.digital` (namespace `/`)
- Handshake auth:
  - `auth: { token: "<access_token>" }`

Flutter Socket.IO example options:

```text
transports: ["websocket"]
autoConnect: true
auth.token: <JWT access token>
```

### WS Client -> Server Events

- `typing:start` `{ channelId }`
- `typing:stop` `{ channelId }`
- `channel:join` `{ channelId }`
- `channel:leave` `{ channelId }`
- `project:join` `{ projectId }`
- `project:leave` `{ projectId }`
- `message:read` `{ channelId }`
- `screen-share:start` `{ roomId, channelId }`
- `screen-share:stop` `{ roomId, channelId }`
- `pong` (reply when server sends `ping`)

### WS Server -> Client Events (important ones)

- Auth/session: `error` (e.g. `{ code: "UNAUTHORIZED" }`), `ping`
- Presence/time: `employee:checkin`, `employee:checkout`, `employee:status`
- Tasks/projects: `task:status_changed`, `task:comment_added`, `task:assigned`, `issue:*`, `sprint:*`
- Reports/KPI: `kpi:alert`, `report:daily_summary_ready`, `report:export_ready`
- Notifications: `notification:new`, `mention:new`, `policy:updated`
- Channels/messages: `channel:*`, `member:*`, `message:*`, `user:typing`
- Voice: `voice:room_created`, `voice:user_joined`, `voice:user_left`, `voice:room_ended`, `voice:user_muted`, `voice:screen_share_started`, `voice:screen_share_stopped`

### WS Room Join API (HTTP helper)

If backend needs to force a user socket into a room:

- `POST /v1/rooms/join`
- Body:

```json
{
  "userId": "user-uuid",
  "projectId": "project-uuid"
}
```

Response:

```json
{
  "joined": true
}
```

## Required API Workflow

Use this order in agent startup/runtime:

1. `POST /agent/register`
2. `GET /agent/config`
3. `POST /agent/session/sync`
4. Runtime loop:
   - `POST /agent/activity/heartbeat` every ~30 seconds
   - `POST /agent/activity/batch` every N seconds or when buffer reaches threshold

## 1) Register Agent

`POST /v1/agent/register`

Request body:

```json
{
  "hostname": "DESKTOP-AB12CD",
  "agentVersion": "1.3.0"
}
```

Success response (example):

```json
{
  "success": true,
  "data": {
    "status": "registered",
    "workSessionId": "a1b2c3d4-1111-2222-3333-444455556666"
  }
}
```

## 2) Get Config

`GET /v1/agent/config`

Success response (example):

```json
{
  "success": true,
  "data": {
    "trackingEnabled": true,
    "heartbeatIntervalSecs": 30,
    "batchFlushIntervalSecs": 120
  }
}
```

Agent behavior:

- If `trackingEnabled=false`, stop sending records and heartbeat.
- Use returned intervals as source of truth when present.

## 3) Session Sync

`POST /v1/agent/session/sync`

No body required.

Success response (example):

```json
{
  "success": true,
  "data": {
    "hasActiveSession": true,
    "workSessionId": "a1b2c3d4-1111-2222-3333-444455556666"
  }
}
```

Agent behavior:

- If `hasActiveSession=false`, keep collecting only minimal local cache or pause batching.
- If `hasActiveSession=true`, use returned `workSessionId` for batch sends.

## 4) Heartbeat

`POST /v1/agent/activity/heartbeat`

Request body:

```json
{
  "currentApp": "Google Chrome",
  "activityType": "active",
  "workSessionId": "a1b2c3d4-1111-2222-3333-444455556666",
  "activeTabUrl": "https://app.rwptms.com/projects/board"
}
```

Success response:

```json
{
  "success": true,
  "data": {
    "ok": true,
    "workSessionId": "a1b2c3d4-1111-2222-3333-444455556666"
  }
}
```

## 5) Activity Batch

`POST /v1/agent/activity/batch`

Request body:

```json
{
  "workSessionId": "a1b2c3d4-1111-2222-3333-444455556666",
  "agentTimestamp": "2026-04-17T09:22:45Z",
  "records": [
    {
      "appName": "Google Chrome",
      "windowTitle": "Sprint board - RWPTMS",
      "activityType": "active",
      "startedAt": "2026-04-17T09:22:10Z",
      "endedAt": "2026-04-17T09:22:40Z",
      "durationSecs": 30,
      "sequenceNumber": 1842,
      "chainHash": "optional-hash",
      "signature": "optional-signature",
      "activeTabUrl": "https://app.rwptms.com/projects/board"
    }
  ]
}
```

Success response (example):

```json
{
  "success": true,
  "data": {
    "accepted": true,
    "processedCount": 1
  }
}
```

## Break API (Agent Integration)

Use time APIs for break handling (not `/agent/*` APIs).

### Endpoints

- `POST /v1/time/break/start`
- `POST /v1/time/break/end`
- Optional list/history: `GET /v1/time/breaks`

Use standard auth header:

- `Authorization: Bearer <access_token>`

### Start Break

`POST /v1/time/break/start`

Request body:

```json
{
  "breakType": "short_break"
}
```

Allowed `breakType` values:

- `short_break`
- `lunch_break`
- `other`

Success response shape:

```json
{
  "success": true,
  "data": {}
}
```

### End Break

`POST /v1/time/break/end`

No body required.

Success response shape:

```json
{
  "success": true,
  "data": {}
}
```

### Agent Runtime Behavior For Breaks

1. Ensure user has active work session before calling break start.
2. On `break/start` success:
   - set local state `onBreak=true`
   - pause/annotate productivity timers as needed in UI.
3. On `break/end` success:
   - set local state `onBreak=false`
   - resume normal activity state.
4. On app restart/reconnect:
   - reconcile session state from server (`/v1/time/session/validate` or existing session sync flow)
   - restore break status from server truth, not local cache only.
5. Never mark break as final locally before server success.

### Error Handling (Flutter)

- `401/403`: refresh token / re-login.
- `400 VALIDATION_ERROR`: invalid `breakType`.
- `404/NOT_FOUND` (or similar): no active work session / no active break to end.
- Keep local state unchanged on failed calls, show user-friendly message, and allow retry.

## Check-In / Check-Out API (Location Handling)

Use time APIs for session start/end with optional GPS coordinates:

- `POST /v1/time/checkin`
- `POST /v1/time/checkout`
- Optional pre-check: `GET /v1/time/checkin-requirements/me`

Use auth header:

- `Authorization: Bearer <access_token>`

### Check-In Request

`POST /v1/time/checkin`

Request body:

```json
{
  "timezone": "Africa/Cairo",
  "lat": 30.0444,
  "lng": 31.2357,
  "accuracyM": 15,
  "deviceInfo": "flutter-agent 1.3.0 windows",
  "force": false,
  "overrideReason": "optional manager reason"
}
```

Field notes:

- `timezone` optional, but recommended (IANA timezone)
- `lat` + `lng` optional, required when org policy enforces location
- `accuracyM` optional GPS accuracy in meters
- `deviceInfo` optional metadata for audits/debug
- `force` and `overrideReason` are manager override controls for strict location policies

### Check-Out Request

`POST /v1/time/checkout`

Request body uses same fields as check-in:

```json
{
  "timezone": "Africa/Cairo",
  "lat": 30.0444,
  "lng": 31.2357,
  "accuracyM": 20,
  "deviceInfo": "flutter-agent 1.3.0 windows",
  "force": false,
  "overrideReason": "optional manager reason"
}
```

### Success Response Shape

Both endpoints return standard envelope:

```json
{
  "success": true,
  "data": {}
}
```

### Location Workflow In Agent

1. Before check-in, optionally call `GET /v1/time/checkin-requirements/me` to know if location is required.
2. If location required:
   - request OS location permission
   - collect `lat/lng/accuracyM`
   - submit check-in/check-out with coordinates
3. If location unavailable:
   - block normal user flow
   - show actionable message (enable location permission/GPS)
4. If backend returns location policy rejection:
   - present reason to user
   - only allow retry with `force=true` for authorized manager/admin flows
5. Persist last valid location sample locally for diagnostics (not as source of truth).

### Error Handling For Check-In/Check-Out

- `LOCATION_OUT_OF_RANGE`: show "outside allowed location" and prevent blind retry.
- `NOT_FOUND` / session-related errors: no active session or already checked out; trigger session sync.
- `401/403`: refresh token or re-login.
- `SERVICE_UNAVAILABLE`: backend/time service issue; retry with backoff.
- `VALIDATION_ERROR`: malformed payload (lat/lng types, timezone format, etc.).

## Batch Limits (Recommended)

To avoid oversized payloads:

- Max records per batch: `50-100`
- Flush interval: every `30-120s`
- Max body size target: `< 256 KB`
- If offline: queue locally, retry with backoff

## Validation Rules To Respect

- `agentTimestamp` must be close to server time (drift <= 60s).
- `startedAt < endedAt`
- `durationSecs` should match timestamps (within small tolerance).
- Avoid future timestamps.
- `activityType` must be `active` or `idle`.
- `workSessionId` must be valid UUID.

## Error Response Contract

All errors follow envelope:

```json
{
  "success": false,
  "error": {
    "code": "CLOCK_DRIFT_EXCEEDED",
    "message": "Agent clock drift exceeded 60 seconds",
    "requestId": "47516e42-3f5e-4f31-b7b8-21359150a67b"
  }
}
```

Common codes to handle:

- `UNAUTHORIZED` / `FORBIDDEN`: token invalid/expired -> refresh login.
- `CLOCK_DRIFT_EXCEEDED`: resync device time; resend with current UTC timestamp.
- `AGENT_NOT_REGISTERED`: call `register` again then retry.
- `VALIDATION_ERROR`: fix payload shape and retry.

## Flutter Agent Retry Strategy

- For 5xx/network errors: retry with exponential backoff.
- For 4xx validation errors: do not blind-retry same payload.
- Keep local queue with idempotent records.
- Keep a per-session monotonic `sequenceNumber`.

## Minimal Runtime Loop

1. Login -> store access token.
2. Register.
3. Fetch config.
4. Sync session.
5. Start heartbeat timer.
6. Buffer activity records locally.
7. Flush batch periodically.
8. On token expiry, refresh token and continue.

