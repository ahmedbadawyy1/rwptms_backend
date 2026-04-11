# Frontend guide: Communication (chat, DMs, voice, notifications)

This document describes how to implement the **RWPTMS communication** features in a web or mobile client using the **API Gateway** (`/v1`) and **WebSocket** (ws-gateway). It reflects the current backend behavior.

---

## 1. Base URL, versioning, and auth

| Item | Value |
|------|--------|
| **REST base** | `{GATEWAY_URL}/v1` (e.g. `http://localhost:3000/v1`) |
| **Auth** | `Authorization: Bearer <access_token>` on every request |
| **User context** | JWT includes `userId`, `orgId`, `role` — gateway forwards them to services |

### Response envelope

Most gateway handlers return:

```json
{
  "success": true,
  "data": { ... },
  "request_id": "optional"
}
```

Read **`data`** for payloads. Handle RPC/validation errors as your HTTP client reports (4xx/5xx).

---

## 2. Domain concepts

| Concept | Notes |
|--------|--------|
| **Channel types** | `general`, `team`, `direct`, `custom` |
| **#general / #announcements** | Auto-created per org; members added by backend flows |
| **DM** | `type: direct`; open via **get-or-create DM** API. The gateway adds **`peerUserId`** (the other user) and a **`peer`** profile object so each user sees the **other** person’s name in the header/sidebar (not the internal `dm-…` slug). |
| **Unread** | Backend computes unread counts per channel in list; mark read via REST or socket |
| **Mute (notifications)** | Per-channel **`isMuted`** on membership: user still sees channel but **does not get chat push/in-app notifications** for new messages (see §7) |
| **Threads** | `parentId` on send = reply to a **top-level** message; list replies via thread endpoint |

---

## 3. REST APIs — Channels

Base path: **`/v1/channels`**

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/channels` | List channels for current user (sorted: unread, type, name). Includes **`unreadCount`**. For **`type === 'direct'`**, includes **`peerUserId`** and enriched **`peer`** (see §3.1). |
| `POST` | `/v1/channels` | Create **custom** channel. Body: `{ name, description?, type?, memberIds? }` |
| `GET` | `/v1/channels/:id` | Channel detail + **`members`**. For DMs: **`peerUserId`** + **`peer`** (§3.1). |
| `PUT` | `/v1/channels/:id` | Update name/description (manager+) |
| `DELETE` | `/v1/channels/:id` | Archive channel (org admin+; not #general/#announcements) |
| `POST` | `/v1/channels/:id/members` | Add member. Body: `{ userId }` |
| `DELETE` | `/v1/channels/:id/members/:targetUserId` | Remove member |
| `POST` | `/v1/channels/:id/read` | Mark channel read (updates last-read for badges) |
| `GET` | `/v1/channels/:id/pinned` | Pinned messages in channel |
| `PUT` | `/v1/channels/:id/mute` | **Mute/unmute channel for notifications.** Body: `{ isMuted: boolean }` |
| `GET` | `/v1/channels/:id/voice` | List **active** voice rooms in channel (restore UI after refresh) |
| `GET` | `/v1/channels/dm/:targetUserId` | **Get or create DM** with another user (same org). Response includes **`peerUserId`** (= `targetUserId`) and **`peer`** (§3.1). |

### 3.1 Direct messages — `peer` and sidebar titles

For **`type: 'direct'`**, the gateway enriches these responses: **`GET /v1/channels`**, **`GET /v1/channels/:id`**, **`GET /v1/channels/dm/:targetUserId`**.

| Field | Type | Meaning |
|--------|------|--------|
| **`peerUserId`** | `string \| null` | The **other** participant’s user id (not you). Use for avatars, profile links, and `GET /v1/users/:id`. |
| **`peer`** | object \| `null` | Resolved profile for **`peerUserId`**: **`id`**, **`firstName`**, **`lastName`**, **`email`**, **`displayName`**. Prefer **`peer.displayName`** for list rows and chat headers (falls back sensibly if names are empty). |

Non-direct channels omit meaningful `peer` (`null`). If `peer` is `null` but `peerUserId` is set (e.g. transient RPC issue), fall back to **`GET /v1/users/:peerUserId`**.

**DM picker (search org members by name)** — any authenticated org member:

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/users/org-peers?search=&limit=` | Active users in the **same org** except the current user. Optional **`search`** filters email / first / last name; **`limit`** default ~20, max ~50. |

Use **`org-peers`** to build “Start a conversation” / autocomplete; then call **`GET /v1/channels/dm/{selectedUserId}`** to open the DM.

**Frontend flow — sidebar**

1. On app load: `GET /v1/channels` → render list, badges from `unreadCount` (or equivalent in `data`). For DM rows, show **`peer.displayName`** (or **`channel.name`** only if you must).
2. Open DM: `GET /v1/channels/dm/{otherUserId}` → navigate to returned channel `id`.
3. Toggle mute: `PUT /v1/channels/{channelId}/mute` with `{ isMuted: true|false }` → reflect in UI (bell icon).

---

## 4. REST APIs — Messages

Paths are under **`/v1`** (note: not all under `/channels`).

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/channels/:id/messages?cursor=&limit=` | Paginated messages. Use `cursor` from previous `nextCursor`; list is **newest first** per page — **reverse for chat UI** if you want oldest at top. |
| `POST` | `/v1/channels/:id/messages` | Send message. Body: `{ content?, parentId?, mentions? }` — need text and/or attachments via upload. |
| `POST` | `/v1/channels/:id/messages/upload` | Multipart `file` (+ optional `parentId`). Creates message with attachment. |
| `GET` | `/v1/messages/:id/replies` | Thread replies for a **root** message |
| `GET` | `/v1/messages/search?q=&channelId=` | Search (optional filter by channel) |
| `PUT` | `/v1/messages/:id` | Edit own message. Body: `{ content }` |
| `DELETE` | `/v1/messages/:id` | Soft-delete (role rules on backend) |
| `POST` | `/v1/messages/:id/reactions` | Toggle reaction. Body: `{ emoji }` |
| `POST` | `/v1/messages/:id/pin` | Pin. Body: `{ channelId }` |
| `DELETE` | `/v1/messages/:id/pin` | Unpin. Body: `{ channelId }` |
| `GET` | `/v1/messages/:messageId/attachments/:attachmentId/download` | Download attachment (member check server-side) |

**Mentions:** include `@DisplayName` in `content`; backend resolves labels via user-svc. You may also pass explicit `mentions: [userId]` when sending.

**System messages:** `contentType === 'system'` (and system sender id) — render without avatar, muted/italic.

---

## 5. REST APIs — Voice (LiveKit)

| Method | Path | Purpose |
|--------|------|---------|
| `POST` | `/v1/channels/:id/voice` | Create voice room. Body: `{ name? }` → returns `roomId`, `livekitRoom`, etc. |
| `POST` | `/v1/voice/:roomId/join` | Get **LiveKit token** + `livekitWsUrl`; disconnect previous rooms per backend rules |
| `POST` | `/v1/voice/:roomId/leave` | Leave room |
| `DELETE` | `/v1/voice/:roomId` | End room (creator/manager) |
| `GET` | `/v1/voice/:roomId/participants` | Participants |
| `POST` | `/v1/voice/leave-all` | Leave every active voice session (e.g. switch channel) |
| `GET` | `/v1/voice/activity` | Org-wide voice presence for sidebar |
| `POST` | `/v1/voice/:roomId/mute/:targetId` | Moderator mute participant |
| `POST` | `/v1/voice/dm/:targetUserId` | Start DM voice: creates/joins DM channel voice flow |

**Client:** use **LiveKit client SDK** with returned `livekitToken` and `livekitWsUrl`. Handle `leftRoomIds` from join to disconnect old LiveKit rooms.

---

## 6. WebSocket (Socket.io) — ws-gateway

### Connect

- URL: your **WS gateway** (e.g. `ws://localhost:3010` — use env from deployment).
- **Auth:** pass JWT: `socket = io(url, { auth: { token: accessToken }, ... })`

### Automatic rooms (on connect)

Server joins the socket to:

- `org:{orgId}`
- `user:{userId}` (DMs, mentions, personal notifications)
- `channel:{channelId}` for **each channel** returned by `comm.channel.list` (same as REST list)

### Client → server (emit)

| Event | Payload | Effect |
|-------|---------|--------|
| `typing:start` | `{ channelId }` | Others see `user:typing` |
| `typing:stop` | `{ channelId }` | |
| `channel:join` | `{ channelId }` | Join room (e.g. after creating channel) |
| `channel:leave` | `{ channelId }` | Leave room |
| `message:read` | `{ channelId }` | Marks read server-side (sync with REST) |
| `screen-share:start` | `{ roomId, channelId }` | UI + backend screen-share state |
| `screen-share:stop` | `{ roomId, channelId }` | |
| `pong` | | Heartbeat |

### Server → client (listen)

Subscribe to these on the socket:

| Event | Typical payload | UI action |
|-------|------------------|---------|
| `message:new` | `{ message, channelId, ... }` | Append/replace message in channel |
| `message:edited` | `{ messageId, content, editedAt, channelId }` | Update row |
| `message:deleted` | `{ messageId, channelId }` | Remove or show deleted |
| `message:reaction` | `{ messageId, reactions, channelId }` | Update reactions |
| `mention:new` | Mention payload | Toast + navigate; also in `user:{userId}` |
| `channel:created` | `{ channel }` | Refresh sidebar (org room) |
| `channel:updated` | `{ channelId, channel }` | Update sidebar |
| `channel:archived` | `{ channelId }` | Remove or mark archived |
| `member:added` | `{ userId, role }` | Optional refresh members |
| `member:removed` | `{ userId }` | |
| `user:typing` | `{ userId, channelId, isTyping }` | Typing indicator |
| `voice:room_created` | event | Voice UI |
| `voice:user_joined` | `{ userId, roomId, userName? }` | |
| `voice:user_left` | `{ userId, roomId }` | |
| `voice:room_ended` | `{ roomId }` | |
| `voice:user_muted` | `{ userId, roomId, isMuted }` | |
| `voice:screen_share_started` / `stopped` | `{ userId, roomId }` | |
| `notification:new` | notification object | In-app notification center (see §7) |

**Practice:** After **creating** a channel or being **added** to one, you may need to `emit('channel:join', { channelId })` if the socket connected before membership existed (or refetch list and rely on reconnect).

---

## 7. Notifications (chat + mute + preferences)

### In-app notification center

- **List / read / dismiss:** `GET /v1/notifications`, `PATCH /v1/notifications/:id/read`, etc. (see gateway Swagger tag **Notifications**).
- Real-time: listen for **`notification:new`** on the **same Socket.io** connection (user room).

### Chat message notifications

- New messages create notifications of type **`chat_message`** (DM vs channel titles differ on backend).
- **Per-channel mute:** `PUT /v1/channels/:id/mute` with `{ isMuted: true }` — user **stops receiving** new message notifications for that channel (still a member).
- **Global toggles:** `GET/PATCH /v1/notifications/preferences`
  - **`chatMessages`** — non-DM channel message notifications
  - **`dmMessages`** — direct message notifications  
  Both default to `true` when created.

**Suggested UI**

- Channel row: mute toggle → `PUT .../mute`.
- Settings: toggles for `chatMessages` / `dmMessages` → `PATCH .../preferences`.

---

## 8. Suggested implementation order

1. **Auth** — store access token; refresh as you already do for the rest of the app.
2. **Channels** — `GET /v1/channels` + render sidebar with unread badges.
3. **Messages** — `GET messages` + `POST messages` for one channel; then socket `message:*` for live updates.
4. **Read receipts** — `POST .../read` on blur/viewport or socket `message:read`.
5. **DM** — `GET /v1/users/org-peers` (picker) → `GET /v1/channels/dm/:userId` + use **`peer`** for titles + same message stack.
6. **Typing** — `typing:start` / `stop` + `user:typing`.
7. **Notifications** — REST list + socket `notification:new` + preferences/mute.
8. **Voice** — create/join REST + LiveKit SDK + socket voice events.
9. **Threads / search / upload** — add as needed.

---

## 9. Swagger

Open **`{GATEWAY_URL}/api/docs`** with a valid token in **Authorize** to try requests interactively. OpenAPI JSON: **`GET /api/docs-json`**. Tags: **Communication — Channels**, **Communication — Messages**, **Communication — Voice**, **Notifications**, **Users** (includes **`/users/org-peers`**).

---

## 10. Team members (for chat / DM picker)

There is **no** separate `GET /teams/:id/members` route today. Use one of these:

### A — DM / org-wide people search (any org member)

**`GET /v1/users/org-peers?search=&limit=`**

Returns active users in the **same organization** except the current user — intended for **starting a DM** and name search. Not limited to admins (unlike **`GET /v1/users`** below). Pair with **`GET /v1/channels/dm/:targetUserId`** after the user picks someone.

### B — People who can use the **team channel** (comm)

**`GET /v1/channels/:channelId`**

Returns the channel plus **`members`**: rows from `channel_members` (`userId`, `role`, `isMuted`, …). That is exactly “who is in this team chat” (same as team membership for chat purposes). Resolve names/avatars with **`GET /v1/users/:id`** (or your existing user cache).

To find the team channel id from a **team id**: list channels with **`GET /v1/channels`** and pick `type === 'team'` and `teamId` matching (if exposed on the channel object), or store `channelId` when the user opens the team from **`GET /v1/teams`**.

### C — Directory list filtered by team (user-svc, managers/admins)

**`GET /v1/users?teamId=<teamUuid>&page=1&limit=100`**

Returns **users** in that team (joins `team_members`). Same filters as org user list: `search`, `role`, `status`.

**Note:** This route is restricted to **`org_admin`** and **`manager`** in the gateway. Employees should use **(A)** for DM picking, or **(B)** to see who is already in a specific team channel.

---

## 11. Environment (frontend)

| Variable | Purpose |
|----------|---------|
| `VITE_API_URL` / `NEXT_PUBLIC_API_URL` | REST gateway `/v1` |
| WebSocket URL | Separate env for ws-gateway (not always same port as REST) |

Ensure **CORS** allows your web origin; native apps use HTTPS or WS directly without CORS.
