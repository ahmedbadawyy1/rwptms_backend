# Meetings API

Base URL: `/v1`. Authenticated routes require `Authorization: Bearer <access_token>`.

Frontend guide: [31-meetings-frontend-integration.md](./31-meetings-frontend-integration.md)  
Collaboration features: [36-meeting-collab-features.md](./36-meeting-collab-features.md)

Swagger tags: **Meetings**, **Meetings — Public**, **Meetings — Collaboration**

---

## Overview

Scheduled video meetings with:

- Org member invites + external guest emails
- Open join link (`/meet/join/:joinToken`) with optional passcode
- LiveKit audio/video (same stack as Communication voice)
- Email invitations with `.ics` calendar attachment
- Optional 15-minute reminder email (`reminderEmail15MinBefore`)

---

## Authenticated endpoints

| Method | Path | Description |
|--------|------|-------------|
| POST | `/v1/meetings` | Create meeting |
| GET | `/v1/meetings?filter=upcoming\|past` | List meetings for current user |
| GET | `/v1/meetings/:id` | Meeting detail + participants |
| PATCH | `/v1/meetings/:id` | Update meeting |
| DELETE | `/v1/meetings/:id` | Cancel meeting |
| POST | `/v1/meetings/:id/participants` | Add internal `userIds` and/or external `emails` |
| DELETE | `/v1/meetings/:id/participants/:participantId` | Remove invitee |
| POST | `/v1/meetings/:id/regenerate-passcode` | New passcode (host) |
| POST | `/v1/meetings/:id/join` | Join as logged-in user → LiveKit token |
| POST | `/v1/meetings/:id/leave` | Leave meeting |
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
  "externalEmails": ["guest@example.com"]
}
```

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
  "livekitRoom": "rwptms-meeting-..."
}
```

`passcode` is returned once at create/regenerate/toggle-on only.

---

## Public endpoints (no auth)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/public/meetings/:joinToken` | Preview (no passcode value) |
| POST | `/v1/public/meetings/:joinToken/join` | Guest join → LiveKit token |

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
| `meeting.invited` | Participant added |
| `meeting.updated` | Meeting updated |
| `meeting.cancelled` | Meeting cancelled |
| `meeting.reminder_due` | ~15 min before start (if opted in) |

---

## Service

- Microservice: `meeting-svc`
- Database: `rwptms_meeting` (port `5445` local)
- Env: `MEETING_DB_URL`, `LIVEKIT_*`, `PUBLIC_APP_URL`

```bash
docker compose up -d postgres-meeting nats livekit
pnpm start:dev:meeting-svc
```
