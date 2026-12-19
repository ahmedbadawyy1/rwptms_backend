# Meetings — Frontend integration guide

Base URL: **`/v1`**. Authenticated routes require **`Authorization: Bearer <access_token>`**.

| Doc | Purpose |
|-----|---------|
| [30-meetings.md](./30-meetings.md) | HTTP API reference |
| [36-meeting-collab-features.md](./36-meeting-collab-features.md) | Chat, recording audit, attachments, whiteboard, live doc (API) |
| [recurring-meetings-frontend.md](../frontend/apps/meeting-svc/recurring-meetings-frontend.md) | **Recurring meetings FE handoff** — create UI, fixed link, edit/cancel scope |
| [multi-device-sessions-frontend.md](../frontend/apps/meeting-svc/multi-device-sessions-frontend.md) | **Multi-device / Switch device FE handoff** — Meet-parity UX |
| [meeting-room-collab-ui.md](../frontend/apps/meeting-svc/meeting-room-collab-ui.md) | **Frontend handoff** — room UI, entitlements, Socket.IO, QA |
| [meet-hub-frontend.md](../frontend/apps/meeting-svc/meet-hub-frontend.md) | **Meet hub** — instant, join code, open guest link, waiting room |
| [26-communication-frontend-integration.md](./26-communication-frontend-integration.md) | LiveKit / Socket.IO patterns (shared with comm voice) |
| Swagger | `GET /api/docs` → tags **Meetings**, **Meetings — Public**, **Meetings — Collaboration** |

---

## 1) What you are building

A **Zoom-style meeting experience** inside RWPTMS:

| Capability | Backend support |
|------------|-----------------|
| Schedule meetings | `POST /v1/meetings` |
| Recurring meetings | Optional `recurrence` on create (`daily` / `weekly` / `monthly`) |
| Fixed series join link | Same `joinUrl` for every occurrence |
| Invite org members + external emails | `participantUserIds`, `externalEmails`, `POST …/participants` |
| Email invite + `.ics` calendar file | `meeting.invited` → notif-svc (includes `RRULE` when recurring) |
| Optional 15-min reminder email | `reminderEmail15MinBefore` — fires before **each** occurrence |
| Share link + optional passcode | `joinUrl`, `passcodeEnabled` |
| Anyone with link can join | Public `POST /v1/public/meetings/:joinToken/join` |
| HD audio/video | LiveKit (same stack as Communication voice) |
| Add people during live meeting | `POST …/participants` while `status === live` |

**Design goal:** lobby → in-room in **one user action**, with media connected in **&lt; 2 seconds** on a healthy network. Delays usually come from the **frontend** (late permission prompts, serial API calls, cold LiveKit load) — not from scheduling APIs.

---

## 2) Frontend routes (required)

| Route | Auth | Purpose |
|-------|------|---------|
| `/meetings` | Yes | Upcoming / past list |
| `/meetings/new` | Yes | Create meeting wizard |
| `/meetings/:id` | Yes | Detail, lobby, **in-meeting room** (same route — use UI state) |
| `/meet/join/:joinToken` | **No** | Guest join (must match backend `joinUrl`) |

Backend builds share links as:

`{PUBLIC_APP_URL}/meet/join/{joinToken}`

Your guest route **must** be `/meet/join/:joinToken` (not `/meetings/join/...`).

**Notification deep links**

| `reference_type` | `type` | Navigate to |
|------------------|--------|-------------|
| `meeting` | `meeting_invited` | `/meetings/{meetingId}` or `joinUrl` from payload |
| `meeting` | `meeting_reminder` | `/meetings/{meetingId}` (lobby → Join) |

---

## 3) Who can do what (UI rules)

| Action | Who |
|--------|-----|
| Create meeting | Any logged-in org member |
| View meeting in list | Host or invited participant (`GET /v1/meetings`) |
| Update / cancel / end / regenerate passcode | **Host only** (`hostUserId === currentUser.id`) |
| Invite participants (before or during call) | **Host only** |
| Join meeting | Anyone with link (+ passcode if enabled) |
| Remove invitee | Host only |

Show host controls (End meeting, Invite, Copy link, Passcode) only when `meeting.hostUserId === user.id`.

---

## 4) Recommended screen map

### 4.1 Meetings home (`/meetings`)

```
┌─────────────────────────────────────────┐
│  Meetings              [ + New meeting ] │
├─────────────────────────────────────────┤
│  [ Upcoming ] [ Past ]                   │
│  ┌─────────────────────────────────────┐ │
│  │ Q2 Sprint Planning    Today 10:00   │ │
│  │ Host: You · scheduled    [ Join ]   │ │
│  └─────────────────────────────────────┘ │
└─────────────────────────────────────────┘
```

- `GET /v1/meetings?filter=upcoming` / `?filter=past`
- **Join** navigates to `/meetings/:id` (lobby), not straight into LiveKit unless user already in call.

### 4.2 Create meeting (`/meetings/new`)

| Field | API field | Notes |
|-------|-----------|-------|
| Title | `title` | Required |
| Description | `description` | Optional |
| Start / end | `startsAt`, `endsAt` | ISO 8601 UTC |
| Timezone | `timezone` | IANA, e.g. `Africa/Cairo` |
| Require passcode | `passcodeEnabled` | Default `true` |
| Reminder | `reminderEmail15MinBefore` | Email ~15 min before **each** occurrence |
| Recurrence | `recurrence` | Optional; see below |
| Invitees | `participantUserIds`, `externalEmails` | Optional at create |

**Recurrence UI**

| Control | API |
|---------|-----|
| Off / Daily / Weekly / Monthly | `recurrence.frequency` |
| Every N | `recurrence.interval` (default 1) |
| Weekdays (weekly) | `recurrence.byWeekday` e.g. `["MO","WE","FR"]` |
| Ends on date | `recurrence.until` (`YYYY-MM-DD`) |
| Or ends after N | `recurrence.count` (`2`–`52`) |

Require `until` and/or `count`. After create, show and copy **`joinUrl` once** — it stays valid for the whole series (`isRecurring`, `seriesId`).

**Edit / cancel recurring**

| Action | API |
|--------|-----|
| Edit series title / passcode / reminder | `PATCH /v1/meetings/:id` with `scope: "series"` (default) |
| Reschedule one occurrence | `PATCH …` with `scope: "this"` + new times |
| Cancel one occurrence | `DELETE /v1/meetings/:id?scope=this` |
| Cancel entire series | `DELETE /v1/meetings/:id?scope=series` |

Guest route `/meet/join/:joinToken` uses the fixed series token; preview/join resolve to the live or next occurrence automatically.

After `POST /v1/meetings`:

1. Show **one-time** passcode banner if `passcodeEnabled` (user will not see it again except regenerate).
2. Show **Copy join link** (`joinUrl`) — for recurring meetings this link is fixed for the whole series.
3. Redirect to `/meetings/:id`.

### 4.3 Lobby (`/meetings/:id` — before LiveKit)

Purpose: **prepare devices** so “Join now” is instant.

```
┌─────────────────────────────────────────┐
│  Q2 Sprint Planning                      │
│  Starts 10:00 · Host: Ahmed              │
│  ┌──────────────┐  Camera preview        │
│  │ Mic [▼]      │  (getUserMedia early)  │
│  │ Camera [▼]   │                        │
│  └──────────────┘                        │
│  [ Passcode field if passcodeEnabled ]   │
│         [ Join meeting ]                 │
└─────────────────────────────────────────┘
```

**On lobby mount (parallel, do not block UI):**

1. `GET /v1/meetings/:id` — meeting + participants + public `livekitWsUrl` (use for lobby `Room.prepareConnection`; do not wait for join).
2. **Preload** `@livekit/components-react` / `livekit-client` (dynamic import when route loads).
3. **`navigator.mediaDevices.getUserMedia({ audio: true, video: true })`** — ask permission **here**, not after Join.
4. If `status === live`, show badge **“Meeting in progress”**.

**Join window:** backend allows join from **15 minutes before** `startsAt` until `endsAt` (or host ends). If too early, show countdown + disable Join.

### 4.4 In-meeting room (same route, `inCall === true`)

```
┌─────────────────────────────────────────┐
│  Q2 Sprint Planning · 00:12:34          │
│  ┌─────────────────────────────────────┐│
│  │     Video grid (LiveKitRoom)        ││
│  └─────────────────────────────────────┘│
│  [ Mute ] [ Cam ] [ Share ] [ Invite ]   │
│  [ Leave ]          [ End ] (host only)  │
└─────────────────────────────────────────┘
```

### 4.5 Guest join (`/meet/join/:joinToken`)

No JWT.

1. `GET /v1/public/meetings/:joinToken` → title, host, times, `passcodeEnabled`.
2. Form: `displayName` (required), `email` (optional), `passcode` (if `passcodeEnabled`).
3. `POST /v1/public/meetings/:joinToken/join` → `livekitToken`, `livekitWsUrl`, `tokenExpiresAt`, `sessionSecret`. If the waiting room is on, the response is `{ status: "waiting", waitingTicketId, ticketSecret }` — store `ticketSecret` and poll with `?ticketSecret=`.
4. Connect LiveKit immediately (same room component as members).

---

## 5) Low-latency join — critical implementation

This is what makes the product feel **professional**. Follow this sequence exactly.

### 5.1 One-click join flow (authenticated)

```mermaid
sequenceDiagram
  participant User
  participant Lobby
  participant API
  participant LiveKit

  Note over Lobby: On lobby mount (already done)
  Lobby->>Lobby: preload livekit-client
  Lobby->>Lobby: getUserMedia preview

  User->>Lobby: Click Join
  Lobby->>API: POST /v1/meetings/:id/join
  API-->>Lobby: livekitToken + livekitWsUrl + tokenExpiresAt
  Lobby->>LiveKit: connect(token) — no extra HTTP
  LiveKit-->>Lobby: connected
  Lobby->>User: Show video grid
```

**Do**

| Step | Why |
|------|-----|
| Preload LiveKit SDK on lobby route | Avoid 500ms–2s parse load on Join |
| Request mic/camera on lobby | Browser permission dialog before Join |
| Single `POST …/join` then connect | Token is the only gate |
| Show spinner on button only | Not full-page blocking |
| `video={true} audio={true}` defaults | User toggles mute/cam in-room |
| Use `wss://` in production | `LIVEKIT_WS_URL` from join response |

**Do not**

| Anti-pattern | Problem |
|--------------|---------|
| Join → then `GET meeting` again | Extra round-trip |
| Join → fetch participant list → then LiveKit | Adds delay |
| Load LiveKit only after Join click | Cold start lag |
| Ask media permission after Join | Second modal; feels broken |
| Chain guest preview + join + second confirm | One form submit → connect |

### 5.2 React example (minimal)

```tsx
import { LiveKitRoom, VideoConference } from '@livekit/components-react';
import '@livekit/components-styles';

function MeetingRoom({ token, serverUrl, onLeave }: {
  token: string;
  serverUrl: string;
  onLeave: () => void;
}) {
  return (
    <LiveKitRoom
      token={token}
      serverUrl={serverUrl}
      connect={true}
      audio={true}
      video={true}
      onDisconnected={onLeave}
    >
      <VideoConference />
    </LiveKitRoom>
  );
}

async function joinMeeting(meetingId: string, passcode?: string) {
  const res = await api.post(`/v1/meetings/${meetingId}/join`, { passcode });
  const { livekitToken, livekitWsUrl, tokenExpiresAt } = res.data.data;
  return { token: livekitToken, serverUrl: livekitWsUrl, tokenExpiresAt };
}
```

### 5.3 Disconnect comm voice before meetings

If the user was in a **Communication voice room**, disconnect that LiveKit session before connecting to a meeting (same as comm doc: leave voice when entering a different LiveKit room). Only one LiveKit room per tab.

### 5.4 Leave and end

| User action | API | LiveKit |
|-------------|-----|---------|
| Leave | `POST /v1/meetings/:id/leave` | `room.disconnect()` |
| End (host) | `POST /v1/meetings/:id/end` | disconnect all + navigate to list |

Call **leave** API when user clicks Leave (best-effort; still disconnect LiveKit if API fails).

---

## 6) API quick reference

### Authenticated

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| `POST` | `/v1/meetings` | [Create body](#create-meeting-body) | `Meeting` + `passcode` once |
| `GET` | `/v1/meetings?filter=upcoming\|past` | — | `Meeting[]` |
| `GET` | `/v1/meetings/:id` | — | `Meeting` + `participants[]` + `livekitWsUrl` (public signaling URL only) |
| `PATCH` | `/v1/meetings/:id` | partial fields | `Meeting` |
| `DELETE` | `/v1/meetings/:id` | — | `{ success: true }` |
| `POST` | `/v1/meetings/:id/participants` | `{ userIds?, emails? }` | `Meeting` |
| `DELETE` | `/v1/meetings/:id/participants/:participantId` | — | `{ success: true }` |
| `POST` | `/v1/meetings/:id/regenerate-passcode` | — | `{ passcode }` |
| `POST` | `/v1/meetings/:id/join` | `{ passcode? }` | `{ livekitToken, livekitWsUrl, tokenExpiresAt, sessionId, sessionSecret, meeting }` |
| `POST` | `/v1/meetings/:id/token/refresh` | `{ sessionId }` | `{ livekitToken, livekitWsUrl, tokenExpiresAt, role, roomAdmin }` |
| `POST` | `/v1/meetings/:id/screen-share/claim` | `{ sessionId }` | `{ status, activePresenterIdentity }` |
| `POST` | `/v1/meetings/:id/screen-share/release` | `{ sessionId }` | `{ status, activePresenterIdentity }` |
| `POST` | `/v1/meetings/:id/screen-share/stop` | — | host/co-host stop |
| `PATCH` | `/v1/meetings/:id/screen-share/policy` | `{ screenSharePolicy?, allowScreenShareTakeover? }` | updated settings |
| `POST` | `/v1/meetings/:id/leave` | — | `{ success: true }` |
| `POST` | `/v1/meetings/:id/end` | — | `{ success: true }` |

### Public (no auth)

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| `GET` | `/v1/public/meetings/:joinToken` | — | preview (no passcode value) |
| `POST` | `/v1/public/meetings/:joinToken/join` | `{ displayName, email?, passcode? }` | `{ livekitToken, livekitWsUrl, tokenExpiresAt, participantId, sessionSecret }` |
| `POST` | `/v1/public/meetings/:joinToken/token/refresh` | `{ participantId, sessionSecret }` or `{ ticketId }` or `{ hostSecret }` | `{ livekitToken, livekitWsUrl, tokenExpiresAt, role, roomAdmin }` |
| `POST` | `/v1/meet/meetings/:meetingId/token/refresh` | `{ sessionId? }` (Meet JWT) | `{ livekitToken, livekitWsUrl, tokenExpiresAt, role, roomAdmin }` |
| `POST` | `/v1/meet/meetings/:meetingId/screen-share/claim` | `{ sessionId? }` | presenter lock |
| `POST` | `/v1/meet/meetings/:meetingId/screen-share/release` | `{ sessionId? }` | presenter lock |
| `POST` | `/v1/meet/meetings/:meetingId/screen-share/stop` | — | host/co-host |
| `PATCH` | `/v1/meet/meetings/:meetingId/screen-share/policy` | `{ screenSharePolicy?, allowScreenShareTakeover? }` | host/co-host |
| `POST` | `/v1/public/meetings/:joinToken/screen-share/claim` | `{ participantId, sessionSecret }` | guest presenter lock |

All successful HTTP responses use the standard envelope: `{ success: true, data, request_id? }`.

### Create meeting body

```json
{
  "title": "Q2 Sprint Planning",
  "description": "Backlog review",
  "startsAt": "2026-06-20T10:00:00.000Z",
  "endsAt": "2026-06-20T11:00:00.000Z",
  "timezone": "Africa/Cairo",
  "passcodeEnabled": true,
  "reminderEmail15MinBefore": true,
  "participantUserIds": ["a1b2c3d4-e5f6-7890-abcd-ef1234567890"],
  "externalEmails": ["client@acme.com"]
}
```

### Meeting object (shape)

```ts
interface Meeting {
  id: string;
  organizationId: string;
  hostUserId: string;
  title: string;
  description: string | null;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: 'scheduled' | 'live' | 'ended' | 'cancelled';
  livekitRoom: string;
  joinToken: string;
  joinUrl: string;
  passcode: string | null;       // only at create / regenerate / toggle-on
  passcodeEnabled: boolean;
  reminderEmail15MinBefore: boolean;
  settings: { muteOnEntry?: boolean; maxParticipants?: number };
  participants?: MeetingParticipant[];
}

interface MeetingParticipant {
  id: string;
  participantType: 'internal' | 'external';
  userId: string | null;
  email: string | null;
  displayName: string | null;
  role: 'host' | 'attendee';
  joinSource: 'invited' | 'link';
  joinedAt: string | null;
  leftAt: string | null;
}
```

---

## 7) Passcode UX

| `passcodeEnabled` | Lobby (member) | Guest form |
|-------------------|----------------|------------|
| `true` | Show passcode input before Join | Require `passcode` |
| `false` | Hide passcode field | Name only (+ optional email) |

- Store passcode in **sessionStorage** for the meeting id after first successful join (optional) so re-entering lobby does not ask again.
- **Copy link** UI for host: always show `joinUrl`; show passcode in host settings with “Regenerate” → `POST …/regenerate-passcode`.

---

## 8) During a live meeting — invite panel

Host opens **Invite people** sidebar:

```http
POST /v1/meetings/:id/participants
{
  "userIds": ["uuid-from-org-peers"],
  "emails": ["guest@external.com"]
}
```

- Works when `status` is `scheduled` or `live`.
- New invitees get email immediately; if already `live`, subject/body say **join now**.
- Link joiners without invite still work (passcode gate only).

Member picker: `GET /v1/users/org-peers`.

---

## 9) Meeting lifecycle (frontend state)

```mermaid
stateDiagram-v2
  [*] --> scheduled: created
  scheduled --> live: first participant joins
  live --> ended: host ends OR past endsAt
  scheduled --> cancelled: host deletes
  live --> ended: host POST end
  ended --> [*]
  cancelled --> [*]
```

| `status` | UI |
|----------|-----|
| `scheduled` | Lobby + countdown if before join window |
| `live` | “In progress” badge; Join enabled |
| `ended` | Read-only summary; Join disabled |
| `cancelled` | “Cancelled” banner; Join disabled |

Poll `GET /v1/meetings/:id` every **30s** on lobby only if you need live status without websockets (meetings do not emit Socket events today).

---

## 10) Error handling

| `error.code` | HTTP | Show user |
|--------------|------|-----------|
| `INVALID_PASSCODE` | 403 | Wrong passcode — try again |
| `PASSCODE_LOCKED` | 429 | Too many wrong passcodes — wait and retry |
| `TOO_EARLY` | 4xx | Meeting opens 15 minutes before start |
| `MEETING_ENDED` | 403 | Meeting has ended |
| `PARTICIPANT_BANNED` | 403 | Banned or removed from the meeting |
| `ROOM_FULL` | 4xx | Room is full |
| `FORBIDDEN` | 403 | Not allowed (non-host action) |
| `NOT_FOUND` | 404 | Invalid meeting or link |
| `WAITING_TICKET_REDEEMED` | 409 | Waiting ticket already used to mint a token |
| `SCREEN_SHARE_BUSY` | 409 | Another participant already holds the presenter lock |
| `SCREEN_SHARE_FORBIDDEN` | 403 | Role is not allowed to share under `screenSharePolicy` |

Waiting-room join returns `waitingTicketId` and `ticketSecret`. Poll with `?ticketSecret=` — the secret is required. After the first admitted poll, the ticket is redeemed. The same caller may receive the stored join payload again within a short replay window; a later poll returns `WAITING_TICKET_REDEEMED`.

### Token refresh (long meetings / reconnect)

LiveKit tokens expire after `LIVEKIT_TOKEN_TTL` (default **6h**). Join responses keep every existing field and add `tokenExpiresAt` (ISO-8601). Refresh **before** expiry or after a LiveKit reconnect:

| Client | Request |
|--------|---------|
| Portal / workspace JWT | `POST /v1/meetings/:id/token/refresh` + `{ sessionId }` |
| Taskio Meet JWT | `POST /v1/meet/meetings/:meetingId/token/refresh` + optional `{ sessionId }` |
| Guest / public host | `POST /v1/public/meetings/:joinToken/token/refresh` + `{ participantId, sessionSecret }` (or admitted `ticketId`, or `hostSecret`) |

Refresh re-reads host/co-host role, mute-all / share policy, and the Redis ban set. Store `sessionSecret` from join in memory/sessionStorage; do not log it. Ended meetings and banned participants return **403**.

Claim `POST .../screen-share/claim` before publishing a screen track. Tokens omit `SCREEN_SHARE` when `settings.screenSharePolicy` forbids the caller. Room metadata exposes `activePresenterIdentity`. Server packets: `meeting.screen_share.stop` (targeted) and `meeting.presenter_changed` (room).

Always read `error.message` from the envelope for toast text.

---

## 11) Professional UI checklist

- [ ] **Device preview** in lobby (camera mirror)
- [ ] **Mic/cam toggles** before and during call
- [ ] **Participant grid** with active speaker highlight (LiveKit `VideoConference` or custom)
- [ ] **Copy link** + **copy passcode** for host
- [ ] **Timer** in header (elapsed since join — client-side)
- [ ] **Invite modal** (internal multi-select + external emails)
- [ ] **Leave** vs **End for all** (host only on End)
- [ ] **Guest page** branded, no login required
- [ ] **Loading states** on Join button only — never blank screen &gt; 300ms without feedback
- [ ] **Mobile**: request audio-first if video fails (`getUserMedia` fallback)

---

## 12) Environment variables (frontend)

| Variable | Example | Used for |
|----------|---------|----------|
| `VITE_API_BASE_URL` | `https://api.example.com` | REST `/v1/meetings/*` |
| — | (from join response) | `livekitWsUrl` — **do not hardcode** LiveKit URL |

`livekitWsUrl` is returned on **`GET /v1/meetings/:id`** (lobby warmup) and **`POST …/join`** — same value as backend `LIVEKIT_WS_URL` (must be reachable from the user’s browser, typically `wss://rtc.example.com`). API keys are never included.

---

## 13) Local development

```bash
# Backend
docker compose up -d postgres-meeting nats livekit mailhog
pnpm start:dev:meeting-svc
pnpm start:dev   # gateway

# Emails
open http://localhost:8025   # MailHog

# Swagger
open http://localhost:3000/api/docs
```

Frontend: point API to `http://localhost:3000`, guest route `/meet/join/:token`, LiveKit from join response (`ws://localhost:7880` in dev).

---

## 14) Production checklist

- [ ] `PUBLIC_APP_URL` matches frontend origin (join links in emails)
- [ ] `LIVEKIT_WS_URL` is **WSS** and reachable from clients (firewall UDP 50000–50200)
- [ ] `meeting-svc`, `gateway`, `notif-svc`, `postgres-meeting` running
- [ ] Migration applied: `meetings`, `meeting_participants` tables exist
- [ ] SMTP configured (invites + reminders)
- [ ] Frontend routes `/meetings/*` and `/meet/join/:joinToken` deployed

---

## 15) Suggested implementation order

1. List + create meeting (authenticated APIs only)
2. Lobby with device preview + passcode
3. LiveKit join (authenticated) — optimize latency per §5
4. Guest join page (public APIs)
5. In-meeting invite panel + host end/leave
6. Notifications deep links (`meeting_invited`, `meeting_reminder`)
7. Polish: timers, copy link, error toasts, mobile layout
