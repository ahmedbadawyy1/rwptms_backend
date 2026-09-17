# meeting-svc — Customer SaaS Portal

**Gateway:** `/v1/meetings`, `/v1/public/meetings`  
**Entitlement:** `collab.meetings` (+ sub-features for collab panels)

---

## Frontend handoff (send this to FE)

**→ [Meeting room collaboration UI](./meeting-room-collab-ui.md)** — full guide for chat, reactions, cloud recording, host moderation, attachments, whiteboard, live notes, entitlements, layout, Socket.IO, and QA checklist.

**→ [Recurring meetings FE handoff](./recurring-meetings-frontend.md)** — create recurrence UI, fixed series join link, list/detail badges, edit/cancel scope dialogs, types, and QA.

**→ [Multi-device / Switch device FE handoff](./multi-device-sessions-frontend.md)** — Already-in-meeting sheet, switch vs additional, muted second device, roster merge, Moved + Rejoin.

**→ [Taskio Meet hub](./meet-hub-frontend.md)** — `/meet` home, instant meet, join by code, open guest link, waiting room, lock/kick.

**→ [Org admin Meet settings](./meet-org-admin-settings.md)** — `/admin/settings/meet`, policy lock/open.

**→ [Standalone Meet app (meet.taskio.digital)](./taskio-meet-standalone-frontend.md)** — separate FE repo, brand/logo, professional UI, deploy.

Base A/V: [api/31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md)  
API reference: [api/30-meetings.md](../../../api/30-meetings.md) · [api/36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md)

---

## 1. Pages

| Route | Auth | What to build |
|-------|------|---------------|
| `/meet` | JWT | Meet hub (see [meet-hub-frontend.md](./meet-hub-frontend.md)) |
| `/meetings` | JWT | Upcoming / past list |
| `/meetings/new` | JWT | Schedule form (default passcode off) |
| `/meetings/:id` | JWT | Lobby → in-room shell |
| `/meet/join/:joinToken` | Public guest | Open guest lobby → room shell |
| `/meet/join?code=` | Public | Join by meeting code |
| `/admin/settings/meet` | org_admin | Meet policy |

Share link format: `{PUBLIC_APP_URL}/meet/join/{joinToken}`

---

## 2. What the frontend must implement

| Feature | Feature key | Who can use | Frontend responsibility |
|---------|-------------|-------------|-------------------------|
| A/V join | `collab.meetings` | Member + guest | LiveKit connect, mic/cam/share, leave/end |
| Chat | `collab.meetings.chat` | Member + guest | Professional drawer chat (avatars, attachment cards), host PDF export |
| Reactions / raise hand | `collab.meetings.reactions` | Member + guest | LiveKit `publishData` + tile badges |
| Local recording (host device) | `collab.meetings.recording.local` | Host only | MediaRecorder → download on device |
| Cloud recording | `collab.meetings.recording` | Host start/stop; all see indicator | `/recordings/*` + red pill + download |
| Host moderation | `collab.meetings` | Host controls; all react | Mute-all (self-unmute by default), optional lock, ask-to-unmute |
| Attachments | `collab.meetings.attachments` | Member + guest | Presign → upload → complete → list/poll |
| Whiteboard | `collab.meetings.whiteboard` | Member + guest | Exclusive editor + Socket.IO live sync (request/grant like notes) |
| Live notes | `collab.meetings.livedoc` | Member + guest | Host-controlled write roles + Socket.IO + PDF export |
| Post-end export | parent + chat/livedoc | Host / member | 10-minute grace modal (PDF) |

**Do not use browser `MediaRecorder` as the primary recording product.** Cloud recording is LiveKit Room Composite Egress (mic + camera + screen share).

---

## 3. Core A/V APIs

| Method | Path |
|--------|------|
| GET/POST | `/v1/meetings` |
| GET/PATCH/DELETE | `/v1/meetings/:id` |
| POST | `/v1/meetings/:id/join` |
| POST | `/v1/meetings/:id/leave` · `/end` |
| GET/POST | `/v1/public/meetings/:joinToken` · `…/join` |

Join response now also returns late-join state:

```json
{
  "livekitToken": "...",
  "livekitWsUrl": "ws://...",
  "participantId": "uuid",
  "recording": {
    "recordingId": "uuid",
    "status": "recording",
    "startedAt": "2026-07-16T20:00:00.000Z",
    "startedByUserId": "uuid"
  },
  "moderation": {
    "muteAllActive": true,
    "allowParticipantsToUnmute": true,
    "mutedByHost": ["participant-uuid"]
  }
}
```

Use `recording` + `moderation` immediately on join so late joiners show the correct banners/mic lock.

**Mute-all default:** participants **can unmute themselves** unless host sends `{ "allowParticipantsToUnmute": false }`.

**Exports default to branded PDF:**
```json
{ "format": "pdf", "delivery": "download" }
```
for chat and live-doc export endpoints.

---

## 4. Collaboration APIs (quick map)

### Authenticated (`/v1/meetings/:id/...`)

| Feature | Endpoints |
|---------|-----------|
| Chat | `POST/GET chat`, `POST chat/export` |
| Cloud recording | `POST recordings/start`, `POST recordings/stop`, `GET recordings`, `GET recordings/:id`, `GET recordings/:id/download` |
| Recording audit (compat) | `POST/GET recording-events` |
| Moderation | `GET moderation`, `POST moderation/mute-all`, `allow-unmute`, `mute-participant`, `unmute-participant` |
| Engagement | `POST engagement-events` |
| Files | `POST attachments/presign`, `POST attachments/:id/complete`, `GET attachments`, `GET attachments/:id` |
| Board | `POST/GET whiteboard`, `GET permissions`, `POST write-request`, `POST grant-write`, `POST revoke-write` |
| Notes | `POST live-doc/token`, `GET live-doc/permissions`, `POST write-request`, `POST grant-write`, `POST revoke-write`, `POST export`, `DELETE live-doc` |

### Public guest (`/v1/public/meetings/:joinToken/...`)

| Feature | Endpoints |
|---------|-----------|
| Chat | `POST/GET chat` |
| Files | `POST attachments/presign`, `POST …/complete`, `GET attachments`, `GET …/:attachmentId` |
| Board | `POST whiteboard/token`, `GET whiteboard/permissions`, `POST whiteboard/write-request` |
| Notes | `POST live-doc/token`, `GET live-doc/permissions`, `POST write-request`, `POST live-doc/export` |

Full request/response schemas: [meeting-room-collab-ui.md](./meeting-room-collab-ui.md) and [36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md).

---

## 5. Room UI (product shape)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Title · LIVE · timer · 🔴 REC 12:34              [Invite] (host)    │
├────────────────────────────────────────────────────┬─────────────────┤
│                                                    │ Chat | Files    │
│              LiveKit video stage                   │ | Notes         │
│                                                    │                 │
├────────────────────────────────────────────────────┴─────────────────┤
│ [Mic*] [Cam] [Share] [React] [Hand] [Record†] [Mute all†]            │
│ [Chat] [Board] [Files] [Notes]                        [Leave] [End†] │
└──────────────────────────────────────────────────────────────────────┘
  * Mic may be locked by host moderation
  † Host only
```

### Host-only toolbar extras

- **Record / Stop recording**
- **Mute all** (default allows self-unmute) + optional **Prevent unmute** lock
- Participant menu: **Mute** / **Ask to unmute**
- Live-notes pending write requests: Approve / Revoke
- Chat / Notes **Export PDF** (Taskio branded)

### Participant / guest behavior

- See recording consent banner when recording is active
- See “Host muted everyone” when `muteAllActive`
- Mic disabled **only** while unmute is locked (`allowParticipantsToUnmute === false`)
- On “Ask to unmute”, show consent prompt — never auto-enable mic
- Chat: first-letter avatars; image/file cards with download when `scanStatus=clean`
- Guests: no End / Invite / email-blast export

---

## 6. Realtime channels the FE must listen to

| Channel | Topic / events | Purpose |
|---------|----------------|---------|
| LiveKit data | `reaction`, `hand_raised` | Reactions / raise hand |
| LiveKit data (`meeting.control`) | `meeting.recording_state` | Recording banner / timer |
| LiveKit data (`meeting.control`) | `meeting.mute_all`, `meeting.participant_muted`, `meeting.unmute_policy_changed`, `meeting.unmute_requested` | Moderation UI |
| Socket.IO `/collab` | `whiteboard:*`, `whiteboard:permission_changed`, `livedoc:*`, `livedoc:permission_changed` | Board + notes |

Connect collab sockets **lazily** when Board/Notes opens — not on every Join.

---

## 7. Checklist (portal + room)

- [ ] Meetings list + schedule + A/V join (member + guest)
- [ ] Entitlement-gated toolbar (Business vs Enterprise)
- [ ] Chat + reactions + raise hand
- [ ] Attachments upload/list/download
- [ ] Whiteboard Socket.IO sync
- [ ] Live notes host/editor/viewer permissions
- [ ] Cloud recording start/stop/indicator/download
- [ ] Host mute-all + locked unmute + ask-to-unmute consent
- [ ] Post-end 10-minute export grace
- [ ] Full QA checklist in [meeting-room-collab-ui.md](./meeting-room-collab-ui.md) §11
