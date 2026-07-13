# Meeting Collaboration Features — API Reference

Base URL: `/v1`. Authenticated routes require `Authorization: Bearer <access_token>` and parent entitlement `collab.meetings` plus the sub-feature listed below.

Related: [30-meetings.md](./30-meetings.md), [31-meetings-frontend-integration.md](./31-meetings-frontend-integration.md)

---

## Entitlements (plan builder)

| Feature key | Gates |
|---|---|
| `collab.meetings` | Schedule / join / A/V (existing) |
| `collab.meetings.chat` | In-meeting chat + export |
| `collab.meetings.recording` | Client-side recording audit events |
| `collab.meetings.attachments` | File share during live meeting |
| `collab.meetings.whiteboard` | Collaborative whiteboard |
| `collab.meetings.livedoc` | Live notes + export/email |
| `collab.meetings.reactions` | Optional engagement analytics (LiveKit data channel is primary) |

**Business plan default:** `collab.meetings` + chat + reactions.  
**Enterprise:** all meeting sub-features.  
Guests inherit the **host org** entitlements.

---

## LiveKit data-channel schemas (reactions / raise hand)

Primary transport is client-side via LiveKit `publishData`. Backend optional log: `POST /v1/meetings/:id/engagement-events`.

```json
{ "type": "reaction", "emoji": "👏", "participantId": "...", "ts": 1710000000000 }
```

```json
{ "type": "hand_raised", "participantId": "...", "raised": true, "ts": 1710000000000 }
```

- Reactions: `reliable: false`
- Raise hand: `reliable: true`

---

## Authenticated collaboration endpoints

| Method | Path | Feature |
|---|---|---|
| POST | `/v1/meetings/:id/chat` | chat |
| GET | `/v1/meetings/:id/chat` | chat |
| POST | `/v1/meetings/:id/chat/export` | chat |
| POST | `/v1/meetings/:id/recording-events` | recording |
| GET | `/v1/meetings/:id/recording-events` | recording |
| POST | `/v1/meetings/:id/engagement-events` | reactions |
| POST | `/v1/meetings/:id/attachments/presign` | attachments |
| POST | `/v1/meetings/:id/attachments/:attachmentId/complete` | attachments |
| GET | `/v1/meetings/:id/attachments/:attachmentId` | attachments |
| POST | `/v1/meetings/:id/whiteboard` | whiteboard |
| GET | `/v1/meetings/:id/whiteboard` | whiteboard |
| POST | `/v1/meetings/:id/live-doc/token` | livedoc |
| POST | `/v1/meetings/:id/live-doc/export` | livedoc |
| DELETE | `/v1/meetings/:id/live-doc` | livedoc |

### Chat export / live-doc export body

```json
{
  "format": "md",
  "delivery": "email",
  "recipients": ["a@org.com"],
  "extraRecipients": ["manager@client.com"]
}
```

- `delivery=download` → `{ contentBase64, fileName, mimeType }`
- `delivery=email` → host only; emails invite list + `extraRecipients` via notif-svc (`meeting.notes_exported`)
- Guests may download live doc only (no email blast)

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
| POST | `/v1/public/meetings/:joinToken/attachments/presign` |
| POST | `/v1/public/meetings/:joinToken/attachments/:attachmentId/complete` |
| GET | `/v1/public/meetings/:joinToken/attachments/:attachmentId` |
| POST | `/v1/public/meetings/:joinToken/whiteboard/token` |
| POST | `/v1/public/meetings/:joinToken/live-doc/token` |
| POST | `/v1/public/meetings/:joinToken/live-doc/export` |

---

## Collab WebSocket (`collab-svc`)

- Default URL: `COLLAB_WS_URL` (e.g. `http://localhost:3025/collab`)
- Auth: `handshake.auth.token` = `collabToken` from whiteboard/live-doc APIs
- Events:
  - `whiteboard:join` / `whiteboard:update`
  - `livedoc:join` / `livedoc:update`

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
