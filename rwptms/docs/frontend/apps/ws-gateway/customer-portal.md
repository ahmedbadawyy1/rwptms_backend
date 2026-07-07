# ws-gateway — Customer SaaS Portal

**URL:** `wss://ws.taskio.digital` (or `VITE_RWPTMS_WS_URL`)  
**Auth:** Workspace JWT in handshake

---

## 1. Connection

```typescript
import { io, Socket } from 'socket.io-client';

let socket: Socket;

export function connectRealtime(accessToken: string) {
  socket = io(import.meta.env.VITE_RWPTMS_WS_URL, {
    auth: { token: accessToken },
    transports: ['websocket'],
  });

  socket.on('connect', () => {
    socket.emit('join:org', { orgId: getOrgIdFromJwt() });
  });

  socket.on('disconnect', () => scheduleReconnect());
}
```

Disconnect on logout.

---

## 2. Events to handle

| Event | UI action |
|-------|-----------|
| `notification.created` | Badge +1, prepend to feed |
| `task.created` / `task.updated` | Update Kanban card |
| `channel.message.created` | Append chat message |
| `presence.updated` | Online dot on user avatar |

Verify exact names in `ws-gateway/src/events.gateway.ts`.

---

## 3. Room joins

When user navigates:
- Project board → `join:project { projectId }`
- Channel → `join:channel { channelId }`

Leave previous rooms on route change to reduce noise.

---

## 4. Reconnection

1. Exponential backoff (1s, 2s, 4s … max 30s)
2. On reconnect: re-join rooms + refetch active view via REST
3. Show subtle "Reconnecting…" banner

---

## 5. Token refresh

If socket auth fails with 401, refresh REST token and reconnect with new JWT.

---

## 6. Checklist

- [ ] Connect after login
- [ ] Org room on connect
- [ ] Project/channel rooms on navigation
- [ ] Notification + task handlers
- [ ] Reconnect logic
- [ ] Disconnect on logout

**Deep dive:** [FRONTEND_REALTIME_INTEGRATION_2026.md](../../../FRONTEND_REALTIME_INTEGRATION_2026.md)
