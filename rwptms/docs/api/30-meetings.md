# Meetings API

Base URL: `/v1`. Authenticated routes require `Authorization: Bearer <access_token>`.

Frontend guide: [31-meetings-frontend-integration.md](./31-meetings-frontend-integration.md)  
Recurring meetings FE handoff: [recurring-meetings-frontend.md](../frontend/apps/meeting-svc/recurring-meetings-frontend.md)  
Multi-device / Switch device FE handoff: [multi-device-sessions-frontend.md](../frontend/apps/meeting-svc/multi-device-sessions-frontend.md)  
Collaboration features: [36-meeting-collab-features.md](./36-meeting-collab-features.md)  
**DevOps (Taskio Meet public create + migration):** [taskio-meet-devops-setup.md](../deployment/taskio-meet-devops-setup.md)

Swagger tags: **Meetings**, **Meetings — Public**, **Meetings — Collaboration**

---

## Overview

Scheduled video meetings with:

- Org member invites + external guest emails
- Open join link (`/meet/join/:joinToken`) with optional passcode
- **Optional recurrence** (daily / weekly / monthly) with a **fixed join link** for the whole series
- LiveKit audio/video (same stack as Communication voice)
- Email invitations with `.ics` calendar attachment (includes `RRULE` when recurring)
- Optional 15-minute reminder email before **each** occurrence (`reminderEmail15MinBefore`)

---

## Authenticated endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/meetings` | Create meeting (optional `recurrence`) |
| GET | `/v1/meetings?filter=upcoming\|past` | List meetings for current user |
| GET | `/v1/meetings/:id` | Meeting detail + participants + public `livekitWsUrl` (lobby warmup; no LiveKit keys) |
| PATCH | `/v1/meetings/:id` | Update meeting (`scope=this\|series`) |
| DELETE | `/v1/meetings/:id?scope=this\|series` | Cancel occurrence or whole series |
| POST | `/v1/meetings/:id/participants` | Add internal `userIds` and/or external `emails` |
| DELETE | `/v1/meetings/:id/participants/:participantId` | Remove invitee |
| POST | `/v1/meetings/:id/regenerate-passcode` | New passcode (host; applies across series) |
| POST | `/v1/meetings/:id/join` | Join (`mode=auto\|switch\|additional`) → LiveKit token |
| GET | `/v1/meetings/:id/sessions/me` | My device sessions (already-in-meeting detection) |
| POST | `/v1/meetings/:id/sessions/:sessionId/ping` | Device heartbeat (~30s) |
| POST | `/v1/meetings/:id/sessions/:sessionId/leave` | Leave this device only |
| POST | `/v1/meetings/:id/leave` | Leave on all devices |
| POST | `/v1/meetings/:id/end` | End meeting (host) |
| POST | `/v1/meetings/instant` | Start instant meeting (live now) |
| GET | `/v1/meetings/resolve-code?code=` | Resolve short meeting code (member) |
| POST | `/v1/meetings/join-by-code` | Join by code (member) |
| GET | `/v1/meetings/:id/waiting` | Waiting room queue (host/co-host) |
| POST | `/v1/meetings/:id/waiting/admit-all` | Admit all waiting (host/co-host) |
| POST | `/v1/meetings/:id/waiting/:ticketId/admit` | Admit one (host/co-host) |
| POST | `/v1/meetings/:id/waiting/:ticketId/deny` | Deny one (host/co-host) |
| POST | `/v1/meetings/:id/co-hosts` | Promote co-host (host) |
| DELETE | `/v1/meetings/:id/co-hosts/:participantId` | Demote co-host (host) |
| POST | `/v1/meetings/:id/lock` | Lock meeting (host) |
| POST | `/v1/meetings/:id/unlock` | Unlock meeting (host) |
| POST | `/v1/meetings/:id/screen-share/claim` | Claim the single presenter lock (`sessionId`) |
| POST | `/v1/meetings/:id/screen-share/release` | Release presenter lock (`sessionId`) |
| POST | `/v1/meetings/:id/screen-share/stop` | Host/co-host stop current share |
| PATCH | `/v1/meetings/:id/screen-share/policy` | Host/co-host `{ screenSharePolicy, allowScreenShareTakeover }` |
| POST/GET | `/v1/meetings/:id/breakouts` | Create draft breakouts / get state (caller token only) |
| POST | `/v1/meetings/:id/breakouts/open` | Open breakouts; host response includes per-assignee sub-room tokens |
| POST | `/v1/meetings/:id/breakouts/move` | Move participant (`roomIndex` 0 = main) |
| POST | `/v1/meetings/:id/breakouts/broadcast` | Broadcast `meeting.breakout.broadcast` to every breakout |
| POST | `/v1/meetings/:id/breakouts/close` | Close breakouts; meeting stays live |
| POST | `/v1/meetings/:id/breakouts/return` | Fresh main-room token after close |
| POST/GET | `/v1/meetings/:id/polls` | Create poll (host/co-host) / list polls for late joiners |
| POST | `/v1/meetings/:id/polls/:pollId/launch` | Launch poll (host/co-host) |
| POST | `/v1/meetings/:id/polls/:pollId/close` | Close poll (host/co-host) |
| POST | `/v1/meetings/:id/polls/:pollId/vote` | Vote once |
| POST/GET | `/v1/meetings/:id/questions` | Submit / list Q&A |
| POST | `/v1/meetings/:id/questions/:questionId/upvote` | Upvote once |
| POST | `/v1/meetings/:id/questions/:questionId/answer` | Answer (host/co-host) |
| POST | `/v1/meetings/:id/questions/:questionId/dismiss` | Dismiss (host/co-host) |
| GET/PATCH | `/v1/admin/meet/policy` | Org admin Meet policy (org_admin) |

Meeting responses include `meetingCode`, `kind` (`scheduled` \| `instant`), and public `livekitWsUrl` (same as backend `LIVEKIT_WS_URL`; never API key/secret). Default `passcodeEnabled` for **new** meetings is `false`.

### Create body

```json
{
  "title": "Sprint planning",
  "description": "Q2 backlog",
  "startsAt": "2026-06-20T10:00:00.000Z",
  "endsAt": "2026-06-20T11:00:00.000Z",
  "timezone": "Africa/Cairo",
  "passcodeEnabled": true,
  "reminderEmail15MinBefore": true,
  "participantUserIds": ["uuid"],
  "externalEmails": ["guest@example.com"],
  "recurrence": {
    "frequency": "weekly",
    "interval": 1,
    "byWeekday": ["MO", "WE", "FR"],
    "until": "2026-12-31"
  }
}
```

Omit `recurrence` for a one-off meeting.

**Recurrence fields**

| Field | Required | Notes |
|-------|----------|-------|
| `frequency` | yes | `daily` \| `weekly` \| `monthly` |
| `interval` | no | Default `1` (every N periods) |
| `byWeekday` | no | Weekly only: `MO`…`SU` |
| `until` | until **or** count | `YYYY-MM-DD` (max 90 days from first start) |
| `count` | until **or** count | `2`–`52` |

### Create response (excerpt)

```json
{
  "id": "uuid",
  "joinUrl": "https://app.example.com/meet/join/{token}",
  "joinToken": "...",
  "passcode": "482913",
  "passcodeEnabled": true,
  "reminderEmail15MinBefore": true,
  "status": "scheduled",
  "livekitRoom": "rwptms-meeting-...",
  "isRecurring": true,
  "seriesId": "uuid",
  "occurrenceIndex": 0,
  "recurrence": {
    "frequency": "weekly",
    "interval": 1,
    "byWeekday": ["MO", "WE", "FR"],
    "until": "2026-12-31"
  }
}
```

`passcode` is returned once at create/regenerate/toggle-on only.

**Fixed join link:** `joinUrl` / `joinToken` belong to the series. Guests always use the same URL; the backend resolves the live or next upcoming occurrence.

### Multi-device join (authenticated)

Call `GET /v1/meetings/:id/sessions/me` from the lobby. If `alreadyInMeeting`, show Switch / Join as another device.

```json
POST /v1/meetings/:id/join
{
  "mode": "switch",
  "device": { "label": "iPhone", "platform": "ios" },
  "passcode": "482913"
}
```

| `mode` | Behavior |
|--------|----------|
| `auto` (default) | Join if free; **409 `ALREADY_IN_MEETING`** if another device is connected |
| `switch` | Move call to this device; displace others; LiveKit identity `u:{userId}` |
| `additional` | Second device; identity `u:{userId}:s:{sessionId}`; `mediaDefaults` all off |

Response includes `sessionId`, `joinMode`, `mediaDefaults`, `devices`, `displacedSessionIds`.

Ping while connected: `POST /v1/meetings/:id/sessions/:sessionId/ping` every ~30s.  
Leave one device: `POST /v1/meetings/:id/sessions/:sessionId/leave`.  
Leave all: `POST /v1/meetings/:id/leave`.

Frontend handoff: [multi-device-sessions-frontend.md](../frontend/apps/meeting-svc/multi-device-sessions-frontend.md).

### Update / cancel scope

- `PATCH /v1/meetings/:id` with `"scope": "series"` (default for recurring) or `"scope": "this"`
- `DELETE /v1/meetings/:id?scope=this` — cancel one occurrence (default)
- `DELETE /v1/meetings/:id?scope=series` — cancel the whole series

---

## Public endpoints (no auth)

| Method | Path | Description |
|--------|------|-------------|
| **POST** | **`/v1/public/meetings/instant`** | **Create instant meeting without login (Taskio Meet).** Returns LiveKit tokens + `hostSecret` (once). Portal JWT create is unchanged. |
| **POST** | **`/v1/public/meetings/schedule`** | **Schedule a future meeting without login.** Returns join link, code, `hostSecret`. No LiveKit token until host/guest join (opens 15 minutes before start). |
| POST | `/v1/public/meetings/:joinToken/host` | Re-join as host with `hostSecret` |
| POST | `/v1/public/meetings/host/:meetingId/waiting` | List waiting (body: `{ hostSecret }`) |
| POST | `/v1/public/meetings/host/:meetingId/waiting/:ticketId/admit` | Admit waiting guest |
| POST | `/v1/public/meetings/host/:meetingId/waiting/:ticketId/deny` | Deny waiting guest |
| POST | `/v1/public/meetings/host/:meetingId/waiting/admit-all` | Admit all |
| POST | `/v1/public/meetings/host/:meetingId/lock` | Lock room |
| POST | `/v1/public/meetings/host/:meetingId/unlock` | Unlock room |
| POST | `/v1/public/meetings/host/:meetingId/screen-share/claim` | Host claim presenter lock |
| POST | `/v1/public/meetings/host/:meetingId/screen-share/release` | Host release presenter lock |
| POST | `/v1/public/meetings/host/:meetingId/screen-share/stop` | Host stop current share |
| PATCH | `/v1/public/meetings/host/:meetingId/screen-share/policy` | Host update screen-share policy |
| POST | `/v1/public/meetings/:joinToken/screen-share/claim` | Guest claim presenter lock (`participantId` + `sessionSecret`) |
| POST | `/v1/public/meetings/:joinToken/screen-share/release` | Guest release presenter lock |
| POST | `/v1/public/meetings/host/:meetingId/end` | End meeting for everyone |
| GET | `/v1/public/meetings/:joinToken` | Preview (no passcode value); resolves series → next/live occurrence |
| POST | `/v1/public/meetings/:joinToken/join` | Guest join → LiveKit token or `{ status: "waiting", waitingTicketId, ticketSecret }`. Throttled to 20/min per IP. Repeated wrong passcodes return `PASSCODE_LOCKED`. |
| GET | `/v1/public/meetings/:joinToken/waiting/:ticketId?ticketSecret=` | Poll waiting room (ticket secret required) |
| GET | `/v1/public/meetings/by-code/:code` | Preview by short code |
| POST | `/v1/public/meetings/by-code/:code/join` | Guest join by code |
| GET | `/v1/public/meetings/by-code/:code/waiting/:ticketId?ticketSecret=` | Poll waiting (by code, ticket secret required) |

### Public create body

```json
{
  "displayName": "Alex",
  "title": "Quick sync",
  "passcodeEnabled": false,
  "waitingRoomEnabled": false
}
```

Response includes `meetingId`, `meetingCode`, `joinToken`, `joinUrl`, `livekitToken`, `livekitWsUrl`, `participantId`, and **`hostSecret`** (store in the browser for host controls; not returned again).

### Public schedule body

`POST /v1/public/meetings/schedule`

```json
{
  "displayName": "Alex",
  "title": "Weekly sync",
  "startsAt": "2026-10-02T14:00:00.000Z",
  "endsAt": "2026-10-02T15:00:00.000Z",
  "timezone": "Asia/Dubai"
}
```

Length must be 15 minutes–8 hours. `startsAt` must be in the future. Response includes `hostSecret`, `joinUrl`, `meetingCode`, `startsAt`, `endsAt` (no LiveKit token until join). Host starts the room with `POST /v1/public/meetings/:joinToken/host` from 15 minutes before start.

**Portal meetings module is unchanged** — org members still use JWT `POST /v1/meetings` and `POST /v1/meetings/instant`.

### Guest join body

```json
{
  "displayName": "Jane Guest",
  "email": "jane@example.com",
  "passcode": "482913"
}
```

`passcode` required only when `passcodeEnabled` is true on the meeting (or org policy requires passcode).

Preview also returns `guestJoinAllowed`, `meetEnabled`, `meetingCode`.

### Policy errors

| Code | Meaning |
|------|---------|
| `MEET_ORG_DISABLED` | Org disabled Meet |
| `MEET_POLICY_LOCKED` | Org policy blocked action |
| `MEETING_LOCKED` | Host locked the room |

Hub FE handoff: [meet-hub-frontend.md](../frontend/apps/meeting-svc/meet-hub-frontend.md)

---

## NATS events (notif-svc)

| Event | When |
|-------|------|
| `meeting.invited` | Participant added (ICS may include `RRULE`) |
| `meeting.updated` | Meeting updated |
| `meeting.cancelled` | Meeting cancelled |
| `meeting.reminder_due` | ~15 min before **each** occurrence start (if opted in) |

---

## Service

- Microservice: `meeting-svc`
- Database: `rwptms_meeting` (port `5445` local)
- Env: `MEETING_DB_URL`, `LIVEKIT_*`, `PUBLIC_APP_URL`
- Cron: daily spawn keeps an ~8-week window of upcoming occurrences materialized

```bash
docker compose up -d postgres-meeting nats livekit
pnpm start:dev:meeting-svc
```
