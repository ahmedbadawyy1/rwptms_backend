# RWPTMS Desktop Agent — APIs & Runtime Flow

This document lists the **HTTP** and **WebSocket (Socket.IO)** APIs the RWPTMS desktop agent uses and explains the expected **startup + login + session sync** flow.

Primary code references (desktop agent repo):

- `lib/app.dart`
- `lib/services/*.dart`
- `lib/core/constants.dart`
- `lib/core/api_client.dart`

This backend’s source of truth for session state is always the server. The agent must **sync** first and must **not** prompt users to “Check in” if an active session already exists (for example: the user checked in from the portal).

---

## Base URLs

- **HTTP API base**: `kApiBaseUrl` (default `http://127.0.0.1:3000` for local development)
  - Override: `--dart-define=RWPTMS_API_URL=...`
  - May also be saved locally as `server_url` and applied via `ApiClient().updateBaseUrl(url)`.
- **WebSocket base**: `kWsUrl` (default `http://127.0.0.1:3011` for local development)
  - Override: `--dart-define=RWPTMS_WS_URL=...`

All HTTP paths below are relative to `{HTTP_BASE}/v1`. All authenticated calls use `Authorization: Bearer <access_token>`.

### LAN / network access (not localhost-only)

To access RWPTMS from **other devices on the same network**, clients must use the **LAN IP / DNS name** of the machine running the backend (not `127.0.0.1` / `localhost`).

- Example HTTP base: `http://<SERVER_LAN_IP>:3000`
- Example WS base: `http://<SERVER_LAN_IP>:3011`

Backend requirement:

- Gateway must listen on `0.0.0.0` (all interfaces) so it’s reachable on the LAN.
- WS gateway must listen on `0.0.0.0` as well.

Browser/portal requirement (CORS):

- Set `CORS_ORIGINS` to include your portal origin(s), for example:
  - `http://<SERVER_LAN_IP>:5173`
  - `http://localhost:5173` (optional for local dev)

---

## HTTP APIs

### Auth (`/v1/auth/*`)

- **POST** `/v1/auth/login`
  - Body: `email`, `password`, `device_info` (platform, hostname, agent_version)
  - Response:
    - Success: access + refresh tokens (+ user payload)
    - MFA required: `mfa_token`

- **POST** `/v1/auth/mfa/challenge`
  - Body: `mfa_token`, `code`
  - On success: sets tokens, then fetches `/v1/auth/me`

- **POST** `/v1/auth/mfa/send-otp`
  - Body: `mfa_token`

- **POST** `/v1/auth/refresh`
  - Used to restore a previous session on startup (if refresh token exists)
  - Also used for silent refresh on timers and/or when requests fail with 401 due to token expiry

- **GET** `/v1/auth/me`
  - Resolves the current user and org context after setting/restoring a token

- **POST** `/v1/auth/logout`

### Agent (`/v1/agent/*`)

- **POST** `/v1/agent/register`
  - Registers this installation and returns an `installation_id`

- **GET** `/v1/agent/config`
  - Returns monitoring policy (idle threshold, screenshot interval, window title tracking, etc.)

- **POST** `/v1/agent/session/sync`
  - Fallback for aligning the local session if the validate endpoint is unavailable

- **POST** `/v1/agent/activity/batch`
  - Ingests activity segments in batches
  - Typically includes: `workSessionId`, `agentTimestamp`, `records[]`, and optional clock-proof fields

- **POST** `/v1/agent/activity/heartbeat`
  - Lightweight “I’m alive + current status” ping for live dashboards
  - Does not replace the batch ingestion endpoint

- **GET** `/v1/agent/version/latest`
  - Optional update check (some environments may return 404; agent should treat that as “no update info”)

### Time / sessions (`/v1/time/*`)

- **POST** `/v1/time/checkin`
- **POST** `/v1/time/checkout`
- **GET** `/v1/time/session/validate`
  - Lightweight “am I currently checked in?” endpoint
  - Response: `{ active: boolean; sessionId: string | null; userId: string; orgId?: string }`
- **GET** `/v1/time/sessions`
  - Returns sessions ordered most-recent-first; used as the source of truth for “today” when the agent needs timezone-correct behavior
- **POST** `/v1/time/break/start`
- **POST** `/v1/time/break/end`
- **GET** `/v1/time/summary/today` (optional UI)

### Screenshots

- **POST (multipart)** `/v1/screenshots/upload`
  - Uploads captured screenshots with metadata (`capturedAt`, checksum, optional `windowTitle`, etc.)
  - Capture is local; upload should retry with backoff

---

## WebSocket (Socket.IO)

The agent connects to `kWsUrl` using transport `websocket` and auth `{ token }`.

Service: `WebSocketService.connect(token, kWsUrl)`

### Common events

- **`policy:updated`**: refresh config (`GET /v1/agent/config`)
- **`session:force_close`**: force-close local session state and stop monitors
- **`token:expiring_soon`**: trigger silent refresh (`POST /v1/auth/refresh`)
- **`notification:new`**, **`report:export_ready`**, **`task:assigned`**, **`kpi:alert`**: show OS notifications
- **`agent:update_available`**: show OS notification
- **`agent:deregistered`**: logout, clear auth, notify user

Reconnect strategy: increasing delay (e.g. 1, 2, 4, 8, 16, 30s) when disconnect isn’t intentional.

---

## Runtime flow

### A) Startup (before login / session restore)

Entry point (desktop agent): `AgentApp.initState()` → `_runStartupSequence()` (`lib/app.dart`)

Expected order:

1. **Restore session** (if refresh token exists)
   - `POST /v1/auth/refresh`
   - If it fails, the agent transitions to unauthenticated UI
2. **Resolve current user**
   - `GET /v1/auth/me`
   - Persist `user_id` locally if needed for buffering/signing
3. **Organization gate**
   - If the user has no valid org context, the agent must pause agent loops and show a clear “missing organization” state
4. **Register installation** (if needed)
   - `POST /v1/agent/register`
5. **Load policy**
   - `GET /v1/agent/config`
6. **Session reconciliation (critical)**
   - Preferred: `GET /v1/time/session/validate`
   - Fallback: `POST /v1/agent/session/sync`
   - Fallback: `GET /v1/time/sessions` (today)
7. **Adopt active session or wait for user action**
   - If validation/sync indicates **an active session exists** (for example: user checked in from the portal), the agent must:
     - Set local state to “checked in”
     - Show **Check out** (not Check in)
     - Start monitors using the canonical `sessionId`
   - If **no active session exists**, the agent must:
     - Show **Check in**
     - **Not** call `POST /v1/time/checkin` automatically on startup
     - Defer starting monitors until after a user-initiated check-in succeeds
8. **Start monitors** (only after a session id exists)
   - Activity sampling + idle detection
   - Screenshot capture if enabled by policy
9. **Connect WebSocket**
10. **Flush pending buffers**
    - Drain buffered activity/screenshots
11. **Update check** (optional)
    - `GET /v1/agent/version/latest`

### B) User-initiated login (Settings screen)

1. `POST /v1/auth/login`
2. If MFA required:
   - `POST /v1/auth/mfa/challenge`
   - Optional: `POST /v1/auth/mfa/send-otp`
3. On success:
   - `GET /v1/auth/me`
   - Org gate
   - `GET /v1/agent/config`
   - Session reconciliation (validate → sync → sessions)
   - Update UI button: **Check out** if a server session is active; otherwise **Check in**

### C) While a session is active (background loops)

- **Activity sampling**: local periodic sampling; records buffered locally
- **Sync cycle** (periodic): drains activity batch and screenshot queue
  - `POST /v1/agent/activity/batch`
  - `POST /v1/screenshots/upload`
- **Heartbeat** (periodic):
  - `POST /v1/agent/activity/heartbeat`
- **Token refresh** (periodic or on demand):
  - `POST /v1/auth/refresh`

### D) Check-out / end session

- `POST /v1/time/checkout`
- Stop activity + screenshots
- Transition to “idle mode” syncing

---

## Portal check-in → agent sync (required behavior)

If a user checks in from the portal, then opens the desktop agent:

- The agent must **sync session state first** (validate/sync/sessions).
- If the server reports an active session, the agent must **not** prompt for check-in again.
- The agent must render the primary action as **Check out** and attach monitoring to the existing server session id.

This prevents duplicated sessions and avoids confusing “check in again” UX.

---

## Notes

- **Token expiry**: `ApiClient` may refresh tokens and retry requests transparently.
- **ACTIVE_SESSION_EXISTS (409)**: if the agent attempts `POST /v1/time/checkin` while a session already exists, treat it as a sync signal:
  - Refetch validation/sessions
  - Update UI to **Check out**
- **Batch vs heartbeat**: heartbeat is for live presence; batches are the historical activity record.

