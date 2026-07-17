# Meeting Room Collaboration — Frontend Handoff

**Audience:** Customer SaaS portal + guest join page  
**Status:** Backend ready — implement & test on the frontend  
**Base API:** `/v1`  
**Related:**
- [31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md) (A/V join)
- [36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md) (API reference)
- [customer-portal.md](./customer-portal.md) (portal overview)

This document tells the frontend team **how to build and gate every meeting collaboration feature** with a professional Zoom-style room UI. Use it as the implementation checklist.

---

## 1. What you are building

| Layer | Who owns it | Tech |
|-------|-------------|------|
| Audio / video / screenshare | Frontend + LiveKit | `@livekit/components-react` |
| Chat, files, cloud recording, moderation, exports | Frontend + Gateway HTTP | REST under `/v1/meetings` |
| Whiteboard + live notes sync | Frontend + `collab-svc` | Socket.IO path `/collab` |
| Reactions / raise hand | Frontend (primary) | LiveKit `publishData` |
| Recording + moderation realtime | Frontend + LiveKit | Reliable data topic `meeting.control` |
| Entitlement gating | Frontend UI + backend 403 | Feature keys below |

**Design goal:** One cohesive in-call experience — video stage + right drawer + bottom toolbar — not separate pages for chat/board/notes.

---

## 2. Routes

| Route | Auth | Purpose |
|-------|------|---------|
| `/meetings` | JWT | List upcoming / past |
| `/meetings/new` | JWT | Schedule |
| `/meetings/:id` | JWT | Lobby → **in-room** (same route, `inCall` state) |
| `/meet/join/:joinToken` | Public | Guest lobby → same room shell |

Share links from backend: `{PUBLIC_APP_URL}/meet/join/{joinToken}`

---

## 3. Entitlements — gate the UI first

Do **not** show a control, then fail with 403. Hide or lock with an upgrade tooltip when the org lacks the feature.

| Feature key | Toolbar / panel | Default plans |
|-------------|-----------------|---------------|
| `collab.meetings` | Join / A/V / schedule / host moderation | Business + Enterprise |
| `collab.meetings.chat` | Chat tab + chat export | Business + Enterprise |
| `collab.meetings.reactions` | Emoji + raise hand | Business + Enterprise |
| `collab.meetings.recording.local` | Local Record — host device save (MediaRecorder) | **Business + Enterprise** |
| `collab.meetings.recording` | Cloud Record / Stop + server archive download | **Enterprise** |
| `collab.meetings.attachments` | Files tray | **Enterprise** |
| `collab.meetings.whiteboard` | Board overlay | **Enterprise** |
| `collab.meetings.livedoc` | Notes tab + export | **Enterprise** |

**Guests** inherit the **host organization’s** entitlements. Same panels apply on `/meet/join/:joinToken`.

On `403` with `FEATURE_NOT_AVAILABLE`: hide the panel.

---

## 4. Professional room layout

### 4.1 In-call shell (`inCall === true`)

```
┌──────────────────────────────────────────────────────────────────────┐
│  Title · LIVE · 00:12:34 · 🔴 REC 00:03:21          [Invite] (host)  │
│  banner: “This meeting is being recorded”                            │
│  banner: “The host muted everyone” (when moderation.muteAllActive)   │
├────────────────────────────────────────────────────┬─────────────────┤
│                                                    │ Tabs:           │
│              LiveKit video stage                   │ Chat | Files    │
│          (grid / speaker / screenshare)            │ | Notes         │
│                                                    │                 │
├────────────────────────────────────────────────────┴─────────────────┤
│ [Mic] [Cam] [Share] [React] [Hand] [Record*] [Mute all*]             │
│ [Chat] [Board] [Files] [Notes]                        [Leave] [End*] │
└──────────────────────────────────────────────────────────────────────┘
  * Host only
```

**Whiteboard:** full-stage overlay (replace or dim video), not a tiny side panel.  
**Reactions:** floating emoji bursts (2s fade). Raise-hand badge on tile + roster.  
**Recording:** red pill + timer in title bar; processing badge after stop; download when completed.  
**Moderation:** locked mic button + host-muted badge on participant tiles.

### 4.2 Guest room

| Control | Guest |
|---------|-------|
| End meeting | Hidden |
| Invite | Hidden |
| Record / Mute all | Hidden (host only) |
| Chat / Board / Notes / Files / React | Same as host-org entitlements |
| Live-doc email export | Hidden — download only |
| Chat email export | Hidden (auth host only) |

### 4.3 Suggested component tree

```
MeetingRoomPage
├── MeetingTopBar              // title, LIVE, REC pill, banners
├── LiveKitStage
├── WhiteboardOverlay
├── RoomSideDrawer
│   ├── ChatPanel
│   ├── FilesPanel
│   └── LiveNotesPanel         // host/editor/viewer roles
├── RoomToolbar                // mic lock aware
├── ParticipantMenu            // mute / ask unmute (host)
├── ReactionLayer
├── UnmuteConsentModal         // on meeting.unmute_requested
└── PostMeetingExportModal
```

### 4.4 Room state to keep in React

Initialize from **join response**, then keep synced via LiveKit `meeting.control` + optional polling:

```ts
type RoomCollabState = {
  recording: {
    recordingId: string;
    status: 'starting' | 'recording' | 'stopping' | 'processing' | 'completed' | 'failed' | 'idle';
    startedAt: string | null;
    startedByUserId: string | null;
  } | null;
  moderation: {
    muteAllActive: boolean;
    allowParticipantsToUnmute: boolean;
    mutedByHost: string[]; // participantIds
  };
  localParticipantId: string;
  isHost: boolean;
};
```

---

## 5. Feature guides

All authenticated calls:

```http
Authorization: Bearer <access_token>
```

Envelope: `{ "success": true, "data": … }`.  
Errors: `{ "success": false, "error": { "code", "message" } }`.

Guests use `/v1/public/meetings/:joinToken/...` (no JWT). Store `participantId` from public join and send it on guest collab calls when accepted.

---

### 5.1 Chat (`collab.meetings.chat`)

**UI — professional messenger layout**

- Drawer tab with scrollable history + input.
- Each message shows a **circular avatar with the sender’s first letter** (consistent color per sender).
- Own messages align **right**; other participants align **left**; system messages centered/muted.
- Late joiners: fetch history on open.
- Poll every 3–5s **or** refetch after send.
- Match `attachmentId` on chat rows to `GET /attachments` items for rich cards:

| Attachment type | Render |
|-----------------|--------|
| Image MIME (`image/png`, `image/jpeg`) | Thumbnail/preview + **Download** button |
| Other file | File card: icon, file name, size, scan badge + **Download** |
| `scanStatus !== clean` | Disable Download; show pending/flagged state |

**Auth**

| Method | Path | Body |
|--------|------|------|
| `POST` | `/v1/meetings/:id/chat` | `{ "body": "Hello" }` |
| `GET` | `/v1/meetings/:id/chat?limit=100` | — |
| `POST` | `/v1/meetings/:id/chat/export` | See export body |

**Guest**

| Method | Path | Body |
|--------|------|------|
| `POST` | `/v1/public/meetings/:joinToken/chat` | `{ "body", "displayName?", "participantId?" }` |
| `GET` | `/v1/public/meetings/:joinToken/chat` | — |

**Export body (default = branded PDF)**

```json
{
  "format": "pdf",
  "delivery": "download"
}
```

Email example (host):

```json
{
  "format": "pdf",
  "delivery": "email",
  "recipients": ["teammate@org.com"],
  "extraRecipients": ["manager@client.com"]
}
```

- Default `format` is **`pdf`** (Taskio-branded PDF with logo/icon).
- `md` / `txt` remain supported for compatibility.
- `delivery: "download"` → `contentBase64`, `fileName` (`.pdf`), `mimeType: application/pdf`
- `delivery: "email"` → host only

**Limits:** max 4000 chars; history ~200.

**FE download helper**

```ts
function downloadBase64File(fileName: string, mimeType: string, contentBase64: string) {
  const bytes = Uint8Array.from(atob(contentBase64), (c) => c.charCodeAt(0));
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
```

---

### 5.2 Reactions & raise hand (`collab.meetings.reactions`)

Primary transport = LiveKit data channel. Optional HTTP audit for analytics.

```ts
await room.localParticipant.publishData(
  new TextEncoder().encode(JSON.stringify({
    type: 'reaction',
    emoji: '👏',
    participantId: localParticipant.identity,
    ts: Date.now(),
  })),
  { reliable: false },
);

await room.localParticipant.publishData(
  new TextEncoder().encode(JSON.stringify({
    type: 'hand_raised',
    participantId: localParticipant.identity,
    raised: true,
    ts: Date.now(),
  })),
  { reliable: true },
);
```

Subscribe on `RoomEvent.DataReceived` → parse JSON → render burst / update hand map.

Optional analytics:

```http
POST /v1/meetings/:id/engagement-events
{ "eventType": "reaction" | "hand_raised" | "hand_lowered", "emoji?": "👏" }
```

---

### 5.3 Recording (plan-gated: local vs cloud)

Two separate entitlements — FE must gate UI from org entitlements:

| Mode | Feature key | Default plans | Where file lives |
|------|-------------|---------------|------------------|
| **A — Local (host device)** | `collab.meetings.recording.local` | Business + Enterprise | Host Downloads (browser) |
| **B — Cloud (server)** | `collab.meetings.recording` | Enterprise | MinIO/S3 → `/recordings/*/download` |

**UI rules**
- Only `.local` → **Record** uses browser/`MediaRecorder` (or LiveKit local record); on Stop, download on the host device; audit via `POST …/recording-events`.
- Cloud entitled → show **Cloud record** (or a mode toggle). Use `/recordings/start|stop` + poll + signed download.
- Both entitled → prefer a clear toggle: **Save to my device** vs **Cloud archive**.
- Neither → hide Record.
- Platform/admin can enable/disable either feature per plan or org override.

#### Local APIs (`collab.meetings.recording.local`)

```http
POST /v1/meetings/:id/recording-events   { "eventType": "recording_started" | "recording_stopped" }
GET  /v1/meetings/:id/recording-events
```

Local UX: start MediaRecorder → audit started → on stop, `a.download` blob to host device → audit stopped.  
**Do not** call `/recordings/start` for local mode (that uses egress CPU/storage).

#### Cloud APIs (`collab.meetings.recording`)

```http
POST /v1/meetings/:id/recordings/start
POST /v1/meetings/:id/recordings/stop          # body optional: { "recordingId": "uuid" }
GET  /v1/meetings/:id/recordings
GET  /v1/meetings/:id/recordings/:recordingId
GET  /v1/meetings/:id/recordings/:recordingId/download
```

Cloud is **server-side** via LiveKit Room Composite Egress (all mics/cameras/screenshare).

#### Cloud response shape

```json
{
  "id": "uuid",
  "meetingId": "uuid",
  "status": "starting",
  "startedAt": "2026-07-16T20:00:00.000Z",
  "startedByUserId": "uuid",
  "completedAt": null,
  "durationSec": null,
  "failureReason": null
}
```

Download response (only when `status=completed`):

```json
{
  "id": "uuid",
  "status": "completed",
  "downloadUrl": "https://...signed...",
  "expiresInSec": 300
}
```

#### Cloud FE flow

1. On join: if `data.recording` is present and status is active → show red REC pill + consent banner immediately.
2. Host clicks **Cloud Record** → `POST …/recordings/start` → set local status `starting`.
3. Listen for reliable LiveKit data on topic **`meeting.control`**:

```json
{
  "type": "meeting.recording_state",
  "recordingId": "uuid",
  "status": "recording",
  "startedAt": "2026-07-16T20:00:00.000Z",
  "startedByUserId": "uuid"
}
```

4. Host clicks **Stop** → `POST …/recordings/stop` → show “Processing recording…”.
5. Poll `GET …/recordings` until `completed` or `failed`.
6. On `completed`, enable **Download** using `/download` (signed URL expires ~5 minutes — fetch fresh when user clicks).
7. On meeting end, backend stops active egress; FE should still show processing/completed in post-meeting UI if available.

#### Cloud UI rules

| Role | UI |
|------|----|
| Host | Cloud Record / Stop; recordings history menu |
| Everyone | Red REC pill + timer; “This meeting is being recorded” banner |
| Late joiner | Read `recording` from join response |
| Failed | Toast + badge; host may start again |

Optional: short notification sound when cloud recording starts.

---

### 5.4 Host moderation (`collab.meetings`)

Zoom-like host controls. Host can silence participants; **host cannot force another person’s mic on**.

#### APIs (authenticated host)

```http
GET  /v1/meetings/:id/moderation
POST /v1/meetings/:id/moderation/mute-all
POST /v1/meetings/:id/moderation/allow-unmute
POST /v1/meetings/:id/moderation/mute-participant
POST /v1/meetings/:id/moderation/unmute-participant
```

Bodies:

```json
// mute-all (DEFAULT — participants may unmute themselves)
{ "allowParticipantsToUnmute": true }

// mute-all + lock unmute (optional strict mode)
{ "allowParticipantsToUnmute": false }

// allow-unmute
{ "allowed": true }

// mute-participant
{ "participantId": "uuid", "lockUnmute": true }

// unmute-participant (ask / allow — never auto-enables mic)
{ "participantId": "uuid" }
```

State:

```json
{
  "muteAllActive": true,
  "allowParticipantsToUnmute": true,
  "mutedByHost": ["participant-uuid-1", "participant-uuid-2"]
}
```

#### Realtime (LiveKit `meeting.control`, reliable)

| `type` | Meaning |
|--------|---------|
| `meeting.mute_all` | Host muted everyone; payload includes `moderation` |
| `meeting.participant_muted` | One participant muted; includes `participantId` + `moderation` |
| `meeting.unmute_policy_changed` | Allow/lock unmute changed |
| `meeting.unmute_requested` | Host asked **you** to unmute — show consent modal |

Subscribe example:

```ts
room.on(RoomEvent.DataReceived, (payload, _participant, _kind, topic) => {
  if (topic !== 'meeting.control') return;
  const msg = JSON.parse(new TextDecoder().decode(payload));
  switch (msg.type) {
    case 'meeting.recording_state':
      setRecording(msg);
      break;
    case 'meeting.mute_all':
    case 'meeting.participant_muted':
    case 'meeting.unmute_policy_changed':
      setModeration(msg.moderation);
      break;
    case 'meeting.unmute_requested':
      if (msg.participantId === localParticipantId) openUnmuteConsent();
      break;
  }
});
```

#### How FE should handle mic controls

| Situation | Mic button |
|-----------|------------|
| After mute-all with `allowParticipantsToUnmute: true` (default) | Mic is muted, but participant **can click to unmute** |
| `allowParticipantsToUnmute === false` and you are not host | Disabled + tooltip “Host locked unmute” |
| Your `participantId` is in `mutedByHost` and unmute is locked | Show host-muted badge; mic stays disabled |
| Received `meeting.unmute_requested` | Modal: “Host is asking you to unmute” → only then call `setMicrophoneEnabled(true)` if user accepts |
| Host clicks Ask to unmute | Call `unmute-participant` only — never call `setMicrophoneEnabled(true)` for someone else |

**Critical rule:** never automatically call `setMicrophoneEnabled(true)` for a remote participant. Server unmute = permission restore + request signal only.

#### Host toolbar UX

1. **Mute all** (default) → mutes everyone except host; participants may unmute themselves.
2. Optional checkbox/toggle in confirm dialog: **“Prevent participants from unmuting”** → sends `allowParticipantsToUnmute: false`.
3. Separate toggle: **Allow participants to unmute** (`POST …/allow-unmute`).
4. Participant overflow menu:
   - Mute participant
   - Ask to unmute
5. Roster shows muted-by-host icon.

Late joiners: apply `moderation` from join response before enabling local mic UI.

---

### 5.5 Attachments (`collab.meetings.attachments`)

**Flow**

```
1. POST …/attachments/presign  { fileName, mimeType, sizeBytes }
2. PUT  uploadUrl  (binary to S3/MinIO)
3. POST …/attachments/:attachmentId/complete
4. GET  …/attachments              → list for refresh / other users
5. GET  …/attachments/:attachmentId → download URL when scanStatus=clean
```

List `data`:

```json
{
  "items": [
    {
      "id": "uuid",
      "fileName": "spec.pdf",
      "mimeType": "application/pdf",
      "sizeBytes": 102400,
      "scanStatus": "clean",
      "uploadedAt": "...",
      "uploadedByUserId": "...",
      "uploadedByParticipantId": "..."
    }
  ],
  "total": 1
}
```

**Auth paths:** `/v1/meetings/:id/attachments/...`  
**Guest paths:** `/v1/public/meetings/:joinToken/attachments/...` (include `participantId` when required)

| Rule | Value |
|------|-------|
| Max size | **25 MB** |
| MIME allowlist | pdf, docx, xlsx, zip, png, jpeg, text/plain, text/markdown |
| When | Meeting **live** + caller in session roster |
| Download | Only when `scanStatus === 'clean'` |

**UI:** drag-drop + picker, progress bar, pending/clean/flagged badges. Poll list every few seconds so other users see new files. Chat `messageType: "attachment"` includes `attachmentId`.

---

### 5.6 Whiteboard (`collab.meetings.whiteboard`)

#### Permission model (exclusive editor — professional edit lock)

| Role | Who | View (live) | Edit |
|------|-----|-------------|------|
| `host` | Meeting host | Yes | Always |
| `editor` | **At most one** host-approved participant | Yes | Yes |
| `viewer` | Everyone else | Yes (live sync) | No — “Request edit access” |

**Everyone entitled must see the Board tab** (including guests). Do not hide Board for guests.

- Only **one non-host editor** at a time (`exclusive: true`). Granting a new editor **automatically revokes** the previous one.
- Host can always draw even while a participant is editor.
- Viewers still receive live `whiteboard:update` broadcasts — they just cannot emit updates (`WHITEBOARD_READ_ONLY`).

#### 1. Get token

| Who | Call |
|-----|------|
| Auth | `POST /v1/meetings/:id/whiteboard` |
| Auth reopen | `GET /v1/meetings/:id/whiteboard` |
| Guest | `POST /v1/public/meetings/:joinToken/whiteboard/token` `{ participantId }` |

```json
{
  "whiteboardId": "uuid",
  "collabToken": "<hmac-token>",
  "wsUrl": "ws://localhost:3025/collab/whiteboard/<uuid>",
  "meetingId": "uuid",
  "organizationId": "uuid",
  "canWrite": false,
  "role": "viewer",
  "exclusive": true,
  "editorId": null
}
```

#### 2. Permissions HTTP

| Method | Auth path | Guest path | Who |
|--------|-----------|------------|-----|
| `GET` | `/whiteboard/permissions` | `/whiteboard/permissions?participantId=` | Anyone |
| `POST` | `/whiteboard/write-request` | `/whiteboard/write-request` | Viewer |
| `POST` | `/whiteboard/grant-write` `{ participantId }` | — | Host |
| `POST` | `/whiteboard/revoke-write` `{ participantId }` | — | Host |

Guest write-request: `{ "participantId": "uuid", "displayName": "Alex" }`.

Host UI: show pending requests; **Approve** = grant (replaces current editor); **Revoke** returns them to viewer. Show who currently holds the pen (`editorId`).

#### 3. Connect Socket.IO — path is always `/collab`:

```ts
import { io } from 'socket.io-client';

function connectCollab(wsUrl: string, collabToken: string) {
  const asHttp = wsUrl.replace(/^ws/i, 'http');
  const u = new URL(asHttp);
  return io(`${u.protocol}//${u.host}`, {
    path: '/collab',
    auth: { token: collabToken },
    transports: ['websocket'],
  });
}
```

#### 4. Protocol

| Client → server | Payload | Server → client |
|-----------------|---------|-----------------|
| `whiteboard:join` | `{ whiteboardId }` | ack `{ ok, snapshotJson, canWrite, role, editorId, exclusive, pendingRequests? }` |
| `whiteboard:update` | `{ whiteboardId, snapshotJson }` | broadcast `whiteboard:update` to all in room |
| — | — | `whiteboard:permission_changed` when grant/revoke/request |

Viewers calling `whiteboard:update` get `{ ok: false, code: "WHITEBOARD_READ_ONLY" }` — keep canvas read-only and show “Request edit access”.

`snapshotJson` = stringified canvas document (Excalidraw / tldraw / custom). Debounce updates 100–300ms. Snapshot persists ~90 days.

**FE checklist**

1. On token / join: if `!canWrite`, disable tools; show Request Edit.
2. Listen `whiteboard:permission_changed` → refresh `canWrite` / host request list / “X is editing”.
3. Host: Approve/Deny pending; Revoke current editor when done.
4. Everyone keeps receiving live strokes — do not disconnect viewers.

---

### 5.7 Live notes (`collab.meetings.livedoc`)

#### Permission model (host-controlled)

| Role | Who | View | Edit |
|------|-----|------|------|
| `host` | Meeting host | Yes | Always |
| `editor` | Host-approved participant | Yes | Yes |
| `viewer` | Everyone else | Yes (live sync) | No — “Request edit access” |

**Everyone entitled must see the Notes tab** (including guests). Do not hide Notes for guests.

#### 1. Token

| Who | Call |
|-----|------|
| Auth | `POST /v1/meetings/:id/live-doc/token` |
| Guest | `POST /v1/public/meetings/:joinToken/live-doc/token` `{ participantId }` |

```json
{
  "collabToken": "...",
  "wsUrl": "ws://localhost:3025/collab/live-doc/<meetingId>",
  "meetingId": "uuid",
  "organizationId": "uuid",
  "canWrite": true,
  "role": "host"
}
```

#### 2. Permissions HTTP

| Method | Auth path | Guest path | Who |
|--------|-----------|------------|-----|
| `GET` | `/live-doc/permissions` | `/live-doc/permissions?participantId=` | Anyone |
| `POST` | `/live-doc/write-request` | `/live-doc/write-request` | Viewer |
| `POST` | `/live-doc/grant-write` `{ participantId }` | — | Host |
| `POST` | `/live-doc/revoke-write` `{ participantId }` | — | Host |

Guest write-request: `{ "participantId": "uuid", "displayName": "Alex" }`.

#### 3. Socket.IO (`path: '/collab'`)

| Event | Direction | Notes |
|-------|-----------|-------|
| `livedoc:join` | C→S | ack: `{ content, canWrite, role, editors, pendingRequests? }` |
| `livedoc:update` | C→S | viewers get `{ ok: false, code: "LIVE_DOC_READ_ONLY" }` |
| `livedoc:update` | S→C | `{ content, from }` — last write wins |
| `livedoc:permission_changed` | S→C | refresh `canWrite` / requests UI |

#### 4. Export / discard

```http
POST /v1/meetings/:id/live-doc/export
{ "format": "pdf", "delivery": "download" | "email", "recipients"?, "extraRecipients"? }

DELETE /v1/meetings/:id/live-doc
```

Guest: `POST /v1/public/meetings/:joinToken/live-doc/export` → branded **PDF download** only.

Default export format is **`pdf`** (Taskio-branded). Use `md`/`txt` only if you explicitly need plain text.

#### UI

```
┌─ Notes ──────────────────────────────┐
│ [Export] [Email] (host)   [Requests 2]│
│ ┌──────────────────────────────────┐ │
│ │ Live markdown editor             │ │
│ │ (readOnly if !canWrite)          │ │
│ └──────────────────────────────────┘ │
│ [Request edit access]  (viewer only) │
└──────────────────────────────────────┘
```

- Viewer: read-only + request button.
- Host: pending requests → Approve (grant) / leave pending; Revoke editors.
- Editor: full edit + “You can edit” badge.
- On `livedoc:permission_changed`, update local `canWrite` immediately.

---

## 6. Meeting end & 10-minute grace export

When host ends (`POST /v1/meetings/:id/end`) or meeting ends:

1. Disconnect LiveKit.
2. Show **PostMeetingExportModal** with countdown from `exportAvailableUntil` (or 10 minutes).
3. Offer chat export + live notes export (download / email as allowed).
4. After grace: disable export — “Export window closed”.
5. Whiteboard snapshot remains longer; do not promise chat/doc forever.
6. Active cloud recording is stopped by backend; if still processing, show status if you surface recordings post-end.

---

## 7. Join sequence (keep A/V fast)

```mermaid
sequenceDiagram
  participant User
  participant Lobby
  participant API
  participant LK as LiveKit
  participant Collab as CollabSocket

  Note over Lobby: Preload LiveKit + getUserMedia
  User->>Lobby: Join
  Lobby->>API: POST join
  API-->>Lobby: livekitToken, recording, moderation
  Lobby->>LK: connect
  Note over Lobby: Apply recording + moderation banners/mic lock
  Note over Lobby: inCall true — show stage
  Lobby->>API: whiteboard/livedoc token only when Board/Notes opens
  Lobby->>Collab: socket connect (lazy)
```

**Rules**

1. Connect collab sockets **lazily** when Board/Notes opens.
2. Apply `recording` + `moderation` from join **before** enabling mic UI.
3. Subscribe to `meeting.control` as soon as LiveKit connects.

---

## 8. Error codes to handle in UI

| Code | When | UI |
|------|------|-----|
| `FEATURE_NOT_AVAILABLE` | Plan missing feature | Hide / lock control |
| `MEETING_NOT_LIVE` | Action before go-live / after end | Toast |
| `MEETING_ENDED` | Ended / cancelled | Leave room |
| `CONFLICT` | Recording already active / not ready | Toast with current state |
| `LIVE_DOC_READ_ONLY` | Viewer tried to edit | Keep read-only |
| `COLLAB_UNAVAILABLE` | collab-svc down | Toast; keep A/V |
| `VALIDATION_ERROR` | Bad MIME / size | Inline error |
| `FORBIDDEN` | Host-only action | Hide control |
| `NOT_FOUND` | Recording / participant missing | Toast |

---

## 9. Frontend env

Prefer API-returned `wsUrl` + `collabToken`. Optional local helpers:

```bash
VITE_API_BASE_URL=http://localhost:3000/v1
VITE_COLLAB_ORIGIN=http://localhost:3025   # Socket.IO origin; path always /collab
```

---

## 10. Implementation phases (recommended)

| Phase | Ship | Test |
|-------|------|------|
| **P0** | Room shell + entitlement-hide toolbar | Business vs Enterprise |
| **P1** | Chat auth + guest | Two browsers, late join history |
| **P2** | Reactions + raise hand | Cross-client animations |
| **P3** | Attachments upload/list/download | 25MB + MIME reject |
| **P4** | Whiteboard Socket.IO sync | Two clients |
| **P5** | Live notes roles + request/grant/revoke | Guest viewer → host grant |
| **P6a** | Local recording (host device) when `.recording.local` | Blob download + audit events |
| **P6b** | Cloud recording start/stop/indicator/download when `.recording` | Mic + screen in MP4 |
| **P7** | Host mute-all + lock unmute + ask-to-unmute | Mic stays off until consent |
| **P8** | Post-end grace export modal | 10-minute countdown |

---

## 11. QA checklist

### Core room
- [ ] Member + guest join A/V
- [ ] Business plan hides Board / Notes / Files / Record
- [ ] Collab down (`COLLAB_UNAVAILABLE`): A/V still works

### Chat / reactions
- [ ] Chat send/receive + late-join history
- [ ] Host chat/notes email with `extraRecipients`
- [ ] Guest cannot email-blast notes
- [ ] Reactions + raise-hand badges sync

### Files / board / notes
- [ ] Attachment <25MB uploads; oversized rejected in UI
- [ ] Attachment list refreshes for other users
- [ ] Whiteboard: user A draws → user B sees within ~300ms
- [ ] Guest Notes tab visible when livedoc entitled
- [ ] Guest cannot edit until host grants write
- [ ] Guest request → host pending → grant → guest can edit
- [ ] Revoke → guest returns to read-only

### Cloud recording
- [ ] Host start → everyone sees REC pill + consent banner
- [ ] Late joiner sees active recording from join payload
- [ ] Stop → processing → completed → download works
- [ ] Recording continues if host switches tabs
- [ ] Failed state is visible and recoverable
- [ ] Only host can start/stop

### Host moderation
- [ ] Mute all mutes everyone except host
- [ ] After mute-all (default), participants can unmute themselves
- [ ] With “Prevent participants from unmuting”, mic stays locked
- [ ] Ask to unmute shows consent prompt (never auto-on)
- [ ] Chat shows first-letter avatars; image/file attachments are downloadable when clean
- [ ] Chat/live-doc export downloads Taskio-branded PDF by default
- [ ] Late joiner receives current moderation state
- [ ] Host-muted badge visible on roster/tiles

### End meeting
- [ ] End → export modal → after timeout buttons disabled
- [ ] Active recording stops safely when meeting ends

---

## 12. Out of scope for this handoff

- Platform admin meeting room UI (feature overrides only).
- Flutter mobile (separate docs under `docs/flutter-mobile/`).
- Treating cloud recording as required for every plan — use local recording for Business cost savings.

---

## 13. Quick API index

### Authenticated (`/v1/meetings/:id/...`)

| Feature | Methods |
|---------|---------|
| Chat | `POST/GET chat`, `POST chat/export` |
| Local recording | `POST/GET recording-events` (feature: `collab.meetings.recording.local`) |
| Cloud recording | `POST recordings/start`, `POST recordings/stop`, `GET recordings`, `GET recordings/:recordingId`, `GET recordings/:recordingId/download` (feature: `collab.meetings.recording`) |
| Moderation | `GET moderation`, `POST moderation/mute-all`, `POST moderation/allow-unmute`, `POST moderation/mute-participant`, `POST moderation/unmute-participant` |
| Engagement | `POST engagement-events` |
| Files | `POST attachments/presign`, `POST attachments/:id/complete`, `GET attachments`, `GET attachments/:id` |
| Board | `POST/GET whiteboard`, `GET whiteboard/permissions`, `POST whiteboard/write-request`, `POST whiteboard/grant-write`, `POST whiteboard/revoke-write` |
| Notes | `POST live-doc/token`, `GET live-doc/permissions`, `POST live-doc/write-request`, `POST live-doc/grant-write`, `POST live-doc/revoke-write`, `POST live-doc/export`, `DELETE live-doc` |

### Public (`/v1/public/meetings/:joinToken/...`)

| Feature | Methods |
|---------|---------|
| Chat | `POST/GET chat` |
| Files | `POST attachments/presign`, `POST …/complete`, `GET attachments`, `GET …/:attachmentId` |
| Board | `POST whiteboard/token`, `GET whiteboard/permissions`, `POST whiteboard/write-request` |
| Notes | `POST live-doc/token`, `GET live-doc/permissions`, `POST live-doc/write-request`, `POST live-doc/export` |

### LiveKit control topic

Topic: `meeting.control`  
Types: `meeting.recording_state`, `meeting.mute_all`, `meeting.participant_muted`, `meeting.unmute_policy_changed`, `meeting.unmute_requested`

Full schemas: [36-meeting-collab-features.md](../../../api/36-meeting-collab-features.md) · Swagger tag **Meetings — Collaboration**.
