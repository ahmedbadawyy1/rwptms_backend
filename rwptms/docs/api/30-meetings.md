# Meetings API

Base URL: `/v1`. Authenticated routes require `Authorization: Bearer <access_token>`.

Frontend guide: [31-meetings-frontend-integration.md](./31-meetings-frontend-integration.md)  
Recurring meetings FE handoff: [recurring-meetings-frontend.md](../frontend/apps/meeting-svc/recurring-meetings-frontend.md)  
Multi-device / Switch device FE handoff: [multi-device-sessions-frontend.md](../frontend/apps/meeting-svc/multi-device-sessions-frontend.md)  
Collaboration features: [36-meeting-collab-features.md](./36-meeting-collab-features.md)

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
| GET | `/v1/meetings/:id` | Meeting detail + participants |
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
| GET | `/v1/public/meetings/:joinToken` | Preview (no passcode value); resolves series → next/live occurrence |
| POST | `/v1/public/meetings/:joinToken/join` | Guest join → LiveKit token for the resolved occurrence |

### Guest join body

```json
{
  "displayName": "Jane Guest",
  "email": "jane@example.com",
  "passcode": "482913"
}
```

`passcode` required only when `passcodeEnabled` is true on the meeting.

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
