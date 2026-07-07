# ws-gateway — Realtime (Socket.IO) Reference

**URL:** `wss://ws.taskio.digital` (`VITE_RWPTMS_WS_URL`) · namespace `/`
**Transport:** Socket.IO (`socket.io-client`), `transports: ['websocket']`
**Auth:** Workspace JWT in the handshake — `io(url, { auth: { token } })`

This is **not** REST — there is no request/response envelope. The server pushes
events; the client emits a few control messages. Errors arrive as an `error` event
(`{ code: 'UNAUTHORIZED' | 'INTERNAL_ERROR' }`) and the socket may close.

---

## Connect

```typescript
import { io, Socket } from 'socket.io-client';

const socket: Socket = io(import.meta.env.VITE_RWPTMS_WS_URL, {
  auth: { token: accessToken },   // workspace access_token
  transports: ['websocket'],
});

socket.on('connect', () => { /* auto-joined to org + user rooms */ });
socket.on('error', (e) => { if (e.code === 'UNAUTHORIZED') reauth(); });
socket.on('session_limit', (e) => showSessionLimitNotice(e));
```

On connect the server **auto-joins** these rooms from the JWT:
`org:{orgId}`, `user:{userId}`, and `manager:{userId}` (managers/admins), plus every
`channel:{id}` the user belongs to.

---

## Client → server (emit)

| Event | Payload | Effect |
|-------|---------|--------|
| `typing:start` | `{ channelId }` | Broadcast `user:typing` (isTyping true) |
| `typing:stop` | `{ channelId }` | Broadcast `user:typing` (isTyping false) |
| `channel:join` | `{ channelId }` | Join a channel room |
| `channel:leave` | `{ channelId }` | Leave a channel room |
| `project:join` | `{ projectId }` | Join a project room (Kanban live) |
| `project:leave` | `{ projectId }` | Leave a project room |
| `message:read` | `{ channelId }` | Mark channel read (server-side) |

---

## Server → client (listen)

### Notifications & policy (`user:` / `org:` rooms)
| Event | Payload |
|-------|---------|
| `notification:new` | Notification object |
| `policy:updated` | New org policy |
| `report:export_ready` | `{ exportId, url }` |
| `report:daily_summary_ready` | `{ date, ... }` |
| `kpi:alert` | Alert object (user/manager/org) |

### Attendance / presence (`org:` room)
| Event | Payload |
|-------|---------|
| `employee:checkin` | `{ userId, orgId, at, location? }` |
| `employee:checkout` | `{ userId, orgId, at }` |
| `employee:status` | `{ userId, status }` |

### Tasks / issues (`project:` + `user:` rooms)
| Event | Payload |
|-------|---------|
| `issue:created` / `issue:updated` / `issue:deleted` | Issue event |
| `issue:assignee_changed` · `task:assigned` | `{ issueId, assigneeId }` |
| `issue:ranked` | `{ issueId, rank, sprintId? }` |
| `issue:commented` · `task:comment_added` | Comment event |
| `task:status_changed` | `{ issueId, status }` |
| `sprint:started` / `sprint:completed` | Sprint event |

### Chat (`channel:` rooms)
| Event | Payload |
|-------|---------|
| `message:new` | Message object |
| `message:edited` | `{ messageId, content, editedAt }` |
| `message:deleted` | `{ messageId }` |
| `message:reaction` | `{ messageId, reactions }` |
| `mention:new` | `{ message, channelId, fromUser }` |
| `user:typing` | `{ userId, channelId, isTyping }` |
| `channel:created` / `channel:updated` / `channel:archived` | Channel event |
| `member:added` / `member:removed` | `{ userId, role? }` |

### Voice (`channel:` rooms)
| Event | Payload |
|-------|---------|
| `voice:room_created` / `voice:room_ended` | `{ roomId, ... }` |
| `voice:user_joined` / `voice:user_left` | `{ userId, roomId }` |
| `voice:user_muted` | `{ userId, roomId }` |
| `voice:screen_share_started` / `voice:screen_share_stopped` | `{ userId, roomId }` |

---

## Notes

- REST remains the source of truth; treat socket events as **cache invalidation / live nudges**. Re-fetch or patch React Query caches on receipt.
- Reconnect with backoff on `disconnect`; re-emit `channel:join` / `project:join` for rooms not auto-joined.
- `session_limit` means the account exceeded allowed concurrent sockets.

---

## Frontend

- [../apps/ws-gateway/customer-portal.md](../apps/ws-gateway/customer-portal.md)
- REST counterparts: [comm-svc.md](./comm-svc.md) · [task-svc.md](./task-svc.md) · [notif-svc.md](./notif-svc.md)
