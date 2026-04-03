# Communication — Frontend integration (Employee + Admin portals)

Base URL: **`/v1`**. All routes require **`Authorization: Bearer <access_token>`**.

WebSocket base (Socket.IO): **`RWPTMS_WS_URL`** (default `http://localhost:3011`).

This document explains how to wire the **Communication** feature into:
- **Employee portal** (chat + DMs + joining voice rooms)
- **Admin/Manager portal** (channel management, moderation actions, announcements policy)

Backend spec reference: [25-communication-system.md](./25-communication-system.md)

---

## 1) High-level flow (recommended)

### On app start (both portals)

- **HTTP**: authenticate as usual and store the access token.
- **Socket.IO connect**: connect to `RWPTMS_WS_URL` with `auth: { token }`.
  - The `ws-gateway` will auto-join the user to:
    - `org:{orgId}`
    - `user:{userId}`
    - `manager:{userId}` if role is manager/admin
    - `channel:{channelId}` for each channel membership (loaded via `comm-svc`)

### On opening the Communication UI

- **GET** `/v1/channels` to load the channel list + unread counts.
- For the selected channel:
  - **GET** `/v1/channels/:id/messages?cursor=&limit=` to load history (cursor-based). **Always refetch from the API after refresh** — do not rely on in-memory state only, or messages will “disappear” on reload.
  - **GET** `/v1/channels/:id/voice` to see **active voice rooms** and restore voice UI after refresh (then `POST /v1/voice/:roomId/join`). See [27-communication-channels-and-voice-howto.md](./27-communication-channels-and-voice-howto.md) §3.0.
  - Join/leave Socket.IO room explicitly when switching channels:
    - emit `channel:join` with `{ channelId }`
    - emit `channel:leave` with `{ channelId }` (previous channel)

---

## 2) Employee portal UX (minimum viable)

### Left sidebar (channel list)

Render grouped sections:
- **Text channels**: `#general`, `#announcements`, `#team-*`, custom channels
- **Direct messages**: channels with `type = direct` (optional)

For each channel item show:
- `name` or `slug`
- **unread badge**: from `GET /v1/channels` (`unreadCount`)

### Main panel (messages)

Basic message card:
- sender name/avatar (from your users API cache)
- timestamp
- content
- attachment chips/thumbnails (optional)

### Compose box

- For **`#announcements`**: if the channel is read-only and the user is not org admin, disable input.
- For all other channels:
  - send on Enter
  - support Shift+Enter newline (if you use a rich editor)

---

## 3) Admin/Manager portal UX (capabilities)

Managers/Admins should see additional actions:
- **Create custom channel**
- **Add/remove members** to channels
- **Pin message** (optional UI)
- **Moderation delete** (backend currently allows manager role to delete messages)

For `#announcements`:
- Show an info banner: “Read-only for employees”
- Only org admin/super admin should be able to post (enforce in UI even if backend also enforces)

---

## 4) HTTP APIs used by the portal

### Channels

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/channels` | List channels + unread counts |
| `POST` | `/v1/channels` | Create custom channel (manager+) |
| `GET` | `/v1/channels/:id` | Channel detail + members |
| `PUT` | `/v1/channels/:id` | Update name/description (manager+) |
| `DELETE` | `/v1/channels/:id` | Archive (org admin+) |
| `POST` | `/v1/channels/:id/members` | Add member (manager+) |
| `DELETE` | `/v1/channels/:id/members/:userId` | Remove member (manager+) |
| `POST` | `/v1/channels/:id/read` | Mark channel read (sets last_read) |
| `GET` | `/v1/channels/:id/pinned` | List pinned messages |

### Messages

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/channels/:id/messages` | Cursor-based history |
| `POST` | `/v1/channels/:id/messages` | Send message |
| `PUT` | `/v1/messages/:id` | Edit own message |
| `DELETE` | `/v1/messages/:id` | Delete own message (or manager) |
| `POST` | `/v1/messages/:id/reactions` | Toggle reaction |
| `POST` | `/v1/messages/:id/pin` | Pin message (manager+) |
| `GET` | `/v1/messages/search?q=...&channelId?=...` | Search messages |

### Voice / Livekit

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/voice/activity` | Per-channel voice presence for **sidebar avatars** (who is in voice) |
| `POST` | `/v1/channels/:id/voice` | Create voice room |
| `POST` | `/v1/voice/:roomId/join` | Get Livekit token + `livekitWsUrl` + `leftRoomIds` (previous sessions auto-left) |
| `POST` | `/v1/voice/:roomId/leave` | Leave one room |
| `POST` | `/v1/voice/leave-all` | Leave **all** voice sessions (explicit disconnect — not for “clicked another text channel”) |
| `DELETE` | `/v1/voice/:roomId` | End room (manager+) |
| `GET` | `/v1/voice/:roomId/participants` | List participants |
| `POST` | `/v1/voice/dm/:targetUserId` | Start DM call |

**Discord-like UX (text channel vs voice session, sidebar, when to leave voice):** [28-communication-discord-like-voice-and-sidebar.md](./28-communication-discord-like-voice-and-sidebar.md)

---

## 5) Cursor pagination for messages

When loading channel history:
- First page: call without `cursor`.
- Next page: pass `cursor = nextCursor` (from response).

UI behavior:
- prepend older messages above the current list
- keep scroll anchored (common “infinite scroll up” behavior)

---

## 6) Socket.IO events to handle (realtime)

### Server → Client events

| Event | When | What to do in UI |
|---|---|---|
| `message:new` | new message sent in a joined channel | append message if active channel; otherwise increment unread |
| `message:edited` | content edited | update message content |
| `message:deleted` | message deleted | remove or mark deleted |
| `message:reaction` | reactions changed | update reaction counts |
| `user:typing` | typing indicator | show “X is typing…” |
| `mention:new` | user was mentioned | show toast + badge in channel list |
| `voice:room_created` | voice room created | show “Voice room active” banner |
| `voice:user_joined` | participant joined | update participants count |
| `voice:user_left` | participant left | update participants count |
| `voice:room_ended` | room ended | hide voice banner, disconnect if needed |

### Client → Server emits

| Emit | Payload | When |
|---|---|---|
| `typing:start` | `{ channelId }` | on first keystroke (debounced) |
| `typing:stop` | `{ channelId }` | after debounce timeout or on send |
| `channel:join` | `{ channelId }` | on channel open |
| `channel:leave` | `{ channelId }` | on channel close/switch |
| `message:read` | `{ channelId }` | when message list becomes visible / scrolled to bottom |

---

## 7) Livekit UI integration (portal)

Recommended approach:

1) In channel header, show a **Join Voice** button when a voice room is active.
2) On click Join:
   - call `POST /v1/voice/:roomId/join`
   - receive `{ livekitToken, livekitWsUrl, leftRoomIds }` — disconnect any previous LiveKit session if `leftRoomIds` is non-empty
   - connect using Livekit SDK:
     - React: `@livekit/components-react` with `<LiveKitRoom token serverUrl>`
   - See [28-communication-discord-like-voice-and-sidebar.md](./28-communication-discord-like-voice-and-sidebar.md) for staying in voice while switching **text** channels.

Notes:
- Media never passes through the NestJS backend; only tokens do.
- Use your own role logic to restrict screen share (managers only if required).

---

## 8) Role-based UI rules (recommended)

Even if backend enforces, keep the UI consistent:

- **Employee**
  - can send messages in `#general` and team/custom channels
  - cannot post in `#announcements`
  - can edit/delete own messages
- **Manager**
  - can create custom channels
  - can add/remove members
  - can pin messages
  - can delete messages in channels they manage
- **Org admin / Super admin**
  - can archive channels
  - can post in `#announcements`

---

## 9) Troubleshooting

### Messages are not realtime

- Ensure Socket.IO connection is established to `RWPTMS_WS_URL`.
- Confirm you emit `channel:join` for the active channel.
- Confirm backend services are all running:
  - `gateway` (HTTP)
  - `ws-gateway` (Socket.IO)
  - `comm-svc` (NATS + DB)

### `NATS_PATTERNS.COMM` is undefined at runtime

- Rebuild shared library: `pnpm run build:shared` (the backend consumes compiled `dist/libs/shared`).

### Voice join returns token but client can’t connect

- Check `LIVEKIT_WS_URL` points to the externally reachable URL (for browser clients, not Docker-internal).
- Confirm Livekit ports are open (TURN/WebRTC UDP range matters in production).

---

## Related

- [25-communication-system.md](./25-communication-system.md)
- Swagger / OpenAPI: `GET /api/docs-json` (UI: `/api/docs`)

