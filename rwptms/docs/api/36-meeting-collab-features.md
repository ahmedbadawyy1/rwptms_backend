# Meeting Collaboration Features — API Reference

Base URL: `/v1`. Authenticated routes require `Authorization: Bearer <access_token>` and parent entitlement `collab.meetings` plus the sub-feature listed below.

**Frontend UI handoff (send to FE):** [meeting-room-collab-ui.md](../frontend/apps/meeting-svc/meeting-room-collab-ui.md)

Related: [30-meetings.md](./30-meetings.md), [31-meetings-frontend-integration.md](./31-meetings-frontend-integration.md)

---

## Entitlements (plan builder)

| Feature key | Gates |
|---|---|
| `collab.meetings` | Schedule / join / A/V (existing) |
| `collab.meetings.chat` | In-meeting chat + export |
| `collab.meetings.recording.local` | Local host-device recording (MediaRecorder) + audit events |
| `collab.meetings.recording` | Cloud recording (LiveKit Egress) + archive download |
| `collab.meetings.attachments` | File share during live meeting |
| `collab.meetings.whiteboard` | Collaborative whiteboard |
| `collab.meetings.livedoc` | Live notes + export/email |
| `collab.meetings.reactions` | Optional engagement analytics (LiveKit data channel is primary) |

**Business plan default:** `collab.meetings` + chat + reactions.  
**Enterprise:** all meeting sub-features.  
Guests inherit the **host org** entitlements.

---

## LiveKit data-channel schemas (chat / reactions / raise hand)

Chat POST still persists the message. The server then broadcasts a RELIABLE `meeting.chat.message` packet on topic `meeting.chat`. `GET` chat remains the history/hydration API.

Raise hand and reactions go through authenticated HTTP. The sender is the JWT / Meet identity / guest `sessionSecret` participant — never a payload `participantId`. Clients may also publish `meeting.intent.*` on topic `meeting.intent`; if a LiveKit data webhook is received, the server derives the sender from the LiveKit participant.

Join and token-refresh responses include `handsRaised`. Room metadata is updated with the same map for late joiners.

```json
{ "type": "meeting.chat.message", "id": "...", "senderIdentity": "u:...", "senderName": "Ada", "body": "Hello", "createdAt": "...", "replyTo": null }
```

```json
{ "type": "meeting.reaction", "emoji": "👏", "participantId": "...", "identity": "u:..." }
```

```json
{ "type": "meeting.hand_changed", "participantId": "...", "raised": true, "handsRaised": { "...": 1 } }
```

---

## Authenticated collaboration endpoints

| Method | Path | Feature |
|---|---|---|
| POST | `/v1/meetings/:id/chat` | chat |
| GET | `/v1/meetings/:id/chat` | chat |
| POST | `/v1/meetings/:id/chat/export` | chat |
| POST | `/v1/meetings/:id/recording-events` | recording.local |
| GET | `/v1/meetings/:id/recording-events` | recording.local |
| POST | `/v1/meetings/:id/recordings/start` | recording (host) |
| POST | `/v1/meetings/:id/recordings/stop` | recording (host) |
| GET | `/v1/meetings/:id/recordings` | recording |
| GET | `/v1/meetings/:id/recordings/:recordingId` | recording |
| GET | `/v1/meetings/:id/recordings/:recordingId/download` | recording |
| POST | `/v1/meetings/:id/engagement-events` | reactions |
| POST | `/v1/meetings/:id/hands` | reactions. Body `{ raised }` |
| POST | `/v1/meetings/:id/hands/lower-all` | reactions (host/co-host) |
| POST | `/v1/meetings/:id/reactions` | reactions. Body `{ emoji }` |
| POST | `/v1/meet/meetings/:meetingId/hands` | Meet JWT. Body `{ raised }` |
| POST | `/v1/meet/meetings/:meetingId/hands/lower-all` | Meet JWT host/co-host |
| POST | `/v1/meet/meetings/:meetingId/reactions` | Meet JWT. Body `{ emoji }` |
| POST | `/v1/meetings/:id/attachments/presign` | attachments |
| POST | `/v1/meetings/:id/attachments/:attachmentId/complete` | attachments |
| GET | `/v1/meetings/:id/attachments` | attachments (list for refresh / other users) |
| GET | `/v1/meetings/:id/attachments/:attachmentId` | attachments (download URL) |
| POST | `/v1/meetings/:id/whiteboard` | whiteboard |
| GET | `/v1/meetings/:id/whiteboard` | whiteboard |
| GET | `/v1/meetings/:id/whiteboard/permissions` | whiteboard |
| POST | `/v1/meetings/:id/whiteboard/write-request` | whiteboard |
| POST | `/v1/meetings/:id/whiteboard/grant-write` | whiteboard (host) |
| POST | `/v1/meetings/:id/whiteboard/revoke-write` | whiteboard (host) |
| POST | `/v1/meetings/:id/live-doc/token` | livedoc |
| GET | `/v1/meetings/:id/live-doc/permissions` | livedoc |
| POST | `/v1/meetings/:id/live-doc/write-request` | livedoc |
| POST | `/v1/meetings/:id/live-doc/grant-write` | livedoc (host) |
| POST | `/v1/meetings/:id/live-doc/revoke-write` | livedoc (host) |
| POST | `/v1/meetings/:id/live-doc/export` | livedoc |
| DELETE | `/v1/meetings/:id/live-doc` | livedoc |
| GET | `/v1/meetings/:id/moderation` | meetings |
| POST | `/v1/meetings/:id/moderation/mute-all` | meetings (host/co-host) |
| POST | `/v1/meetings/:id/moderation/allow-unmute` | meetings (host/co-host) |
| POST | `/v1/meetings/:id/moderation/mute-participant` | meetings (host/co-host) |
| POST | `/v1/meetings/:id/moderation/unmute-participant` | meetings (host/co-host) |
| POST | `/v1/meetings/:id/co-hosts` | meetings (host only). Body `{ participantId }` |
| DELETE | `/v1/meetings/:id/co-hosts/:participantId` | meetings (host only) |
| POST | `/v1/meet/meetings/:meetingId/co-hosts` | Meet JWT host only. Body `{ participantId }` |
| DELETE | `/v1/meet/meetings/:meetingId/co-hosts/:participantId` | Meet JWT host only |
| POST | `/v1/public/meetings/host/:meetingId/co-hosts` | public hostSecret. Body `{ hostSecret, participantId }` |
| DELETE | `/v1/public/meetings/host/:meetingId/co-hosts/:participantId?hostSecret=` | public hostSecret |
| POST | `/v1/meetings/:id/moderation/kick` | meetings (host/co-host). Body `{ participantId, ban? }` |
| GET | `/v1/meetings/:id/bans` | meetings (host/co-host) |
| DELETE | `/v1/meetings/:id/bans/:banId` | meetings (host/co-host) |
| POST | `/v1/meet/meetings/:meetingId/moderation/kick` | Meet JWT host/co-host. Body `{ participantId?, identity?, ban? }` |
| GET | `/v1/meet/meetings/:meetingId/bans` | Meet JWT host/co-host |
| DELETE | `/v1/meet/meetings/:meetingId/bans/:banId` | Meet JWT host/co-host |
| POST | `/v1/public/meetings/host/:meetingId/moderation/kick` | public hostSecret. Body `{ hostSecret, participantId?, identity?, ban? }` |
| GET | `/v1/public/meetings/host/:meetingId/bans?hostSecret=` | public hostSecret |
| DELETE | `/v1/public/meetings/host/:meetingId/bans/:banId?hostSecret=` | public hostSecret |

LiveKit data topic `meeting.control` also carries: `meeting.waiting_updated`, `meeting.room_locked`, `meeting.participant_kicked`, `meeting.role_changed` (see [meet-hub-frontend.md](../frontend/apps/meeting-svc/meet-hub-frontend.md)).

### Recording modes

- **Local** (`collab.meetings.recording.local`): host-device MediaRecorder; audit via `/recording-events`. Default on Business + Enterprise.
- **Cloud** (`collab.meetings.recording`): LiveKit Room Composite Egress → MinIO; control via `/recordings/*`. Default on Enterprise only. Enable/disable per plan or org override in platform admin.

### Cloud recordings

Use `/recordings/start|stop` for the server capture flow. The backend starts a LiveKit Room Composite Egress job that captures participant microphones, cameras, and active screen share into MP4 stored in `rwptms-meeting-recordings`.

`GET /recordings` returns durable recording rows:

```json
{
  "items": [
    {
      "id": "uuid",
      "meetingId": "uuid",
      "status": "starting|recording|stopping|processing|completed|failed",
      "startedAt": "2026-07-16T20:00:00.000Z",
      "completedAt": null,
      "durationSec": null
    }
  ],
  "total": 1
}
```

Download URLs are short-lived and only available when `status=completed`.

### Moderation

Host-only moderation APIs:

```json
POST /v1/meetings/:id/moderation/mute-all
{ "allowParticipantsToUnmute": true }
```

Default is **`allowParticipantsToUnmute: true`** (participants may unmute themselves after mute-all). Send `false` to lock unmute.

```json
POST /v1/meetings/:id/moderation/allow-unmute
{ "allowed": true }
```

```json
POST /v1/meetings/:id/moderation/mute-participant
{ "participantId": "uuid", "lockUnmute": true }
```

`unmute-participant` never turns on another person’s microphone. It only restores permission and sends a reliable unmute request signal to that participant.

### Whiteboard permissions (exclusive editor)

Roles: `host` (always write) · `editor` (**at most one** host-granted) · `viewer` (live view + request).

Unlike live-doc (multiple editors allowed), whiteboard is **exclusive**: granting write to a participant replaces any previous non-host editor. Token / permissions responses include `canWrite`, `role`, `editorId`, `exclusive: true`.

Same body as live-doc for grant/revoke/write-request: `{ "participantId": "uuid", "displayName"?: "…" }`.

Guests: `GET/POST /v1/public/meetings/:joinToken/whiteboard/permissions` and `…/write-request`.

### Live-doc permissions

Roles: `host` (always write) · `editor` (host-granted) · `viewer` (read-only + request).

Token response includes `canWrite` and `role`.

```json
{ "participantId": "uuid" }
```

Body for `grant-write` / `revoke-write`. Write-request (auth or guest) may also send `displayName`.

Guests: `GET/POST /v1/public/meetings/:joinToken/live-doc/permissions` and `…/write-request`.

### Chat export / live-doc export body

```json
{
  "format": "pdf",
  "delivery": "email",
  "recipients": ["a@org.com"],
  "extraRecipients": ["manager@client.com"]
}
```

- Default format is **`pdf`** (Taskio-branded PDF with logo/icon header).
- `delivery=download` → `{ contentBase64, fileName, mimeType }` (`application/pdf` for pdf)
- `delivery=email` → host only; emails invite list + `extraRecipients` via notif-svc (`meeting.notes_exported`)
- Guests may download live doc PDF only (no email blast)
- `md` / `txt` remain available for compatibility

### Attachment presign body

```json
{
  "fileName": "spec.pdf",
  "mimeType": "application/pdf",
  "sizeBytes": 102400
}
```

Max 25 MB. MIME allowlist: pdf, docx, xlsx, zip, png, jpeg, text/plain, text/markdown.  
Download requires **live participant** in Redis session roster and `scan_status=clean`.

---

## Public guest endpoints

| Method | Path |
|---|---|
| POST | `/v1/public/meetings/:joinToken/chat` |
| GET | `/v1/public/meetings/:joinToken/chat` |
| POST | `/v1/public/meetings/:joinToken/hands` | Body `{ participantId, sessionSecret, raised }` |
| POST | `/v1/public/meetings/:joinToken/reactions` | Body `{ participantId, sessionSecret, emoji }` |
| POST | `/v1/public/meetings/host/:meetingId/hands/lower-all` | Body `{ hostSecret }` |
| POST | `/v1/public/meetings/:joinToken/attachments/presign` |
| POST | `/v1/public/meetings/:joinToken/attachments/:attachmentId/complete` |
| GET | `/v1/public/meetings/:joinToken/attachments` |
| GET | `/v1/public/meetings/:joinToken/attachments/:attachmentId` |
| POST | `/v1/public/meetings/:joinToken/whiteboard/token` |
| GET | `/v1/public/meetings/:joinToken/whiteboard/permissions` |
| POST | `/v1/public/meetings/:joinToken/whiteboard/write-request` |
| POST | `/v1/public/meetings/:joinToken/live-doc/token` |
| GET | `/v1/public/meetings/:joinToken/live-doc/permissions` |
| POST | `/v1/public/meetings/:joinToken/live-doc/write-request` |
| POST | `/v1/public/meetings/:joinToken/live-doc/export` |

---

## Collab WebSocket (`collab-svc`)

- Default URL: `COLLAB_WS_URL` (e.g. `http://localhost:3025/collab`)
- Auth: `handshake.auth.token` = `collabToken` from whiteboard/live-doc APIs
- Events:
  - `whiteboard:join` → ack includes `snapshotJson`, `canWrite`, `role`, `editorId`, `exclusive`, `pendingRequests?`
  - `whiteboard:update` → enforced write check; viewers get `{ ok: false, code: "WHITEBOARD_READ_ONLY" }`
  - `whiteboard:permission_changed` (server push after grant/revoke/request)
  - `livedoc:join` → ack includes `content`, `canWrite`, `role`, `editors`, `pendingRequests?`
  - `livedoc:update` → enforced write check; viewers get `{ ok: false, code: "LIVE_DOC_READ_ONLY" }`
  - `livedoc:permission_changed` (server push after grant/revoke/request)

---

## Session / purge behavior

- Redis key `meeting:session:{meetingId}` holds roster + ephemeral chat
- On `meeting.end`: grace window **10 minutes** (`exportAvailableUntil` on `meeting.ended` event)
- After grace: session + live doc purged; whiteboard snapshot retained 90 days; attachments 30 days

---

## Ops

```bash
# DBs
docker compose up -d postgres-meeting postgres-collab redis livekit nats

# Migrations
pnpm migration:run:meeting-svc
pnpm migration:run:collab-svc

# Services
pnpm start:dev:meeting-svc   # NATS + HTTP :3014 (LiveKit webhook)
pnpm start:dev:collab-svc    # NATS + HTTP/WS :3025
```

Env vars: `MEETING_HTTP_PORT`, `COLLAB_HTTP_PORT`, `COLLAB_DB_URL`, `COLLAB_WS_URL`, `COLLAB_TOKEN_SECRET`, `MEETING_ATTACHMENTS_BUCKET`, `MEETING_ATTACHMENT_SKIP_SCAN`, `REDIS_URL`.
