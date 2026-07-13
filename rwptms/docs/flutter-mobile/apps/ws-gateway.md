# ws-gateway — Flutter Mobile Integration

Socket.IO real-time layer for chat, notifications, tasks, and voice presence.

**URL:** `{RWPTMS_WS_URL}` (default `http://localhost:3011`)  
**Transport:** WebSocket only  
**Auth:** JWT in handshake `auth.token`

---

## 1. Connection setup

```dart
// lib/core/realtime/socket_service.dart
import 'package:socket_io_client/socket_io_client.dart' as io;

class SocketService {
  io.Socket? _socket;

  void connect({required String wsUrl, required String accessToken}) {
    _socket?.dispose();
    _socket = io.io(
      wsUrl,
      io.OptionBuilder()
          .setTransports(['websocket'])
          .setAuth({'token': accessToken})
          .enableReconnection()
          .setReconnectionAttempts(10)
          .setReconnectionDelay(2000)
          .build(),
    );

    _socket!
      ..onConnect((_) => debugPrint('WS connected'))
      ..onDisconnect((_) => debugPrint('WS disconnected'))
      ..on('error', (data) => _handleError(data));
  }

  void disconnect() {
    _socket?.dispose();
    _socket = null;
  }

  void on(String event, void Function(dynamic) handler) {
    _socket?.on(event, handler);
  }

  void emit(String event, dynamic data) {
    _socket?.emit(event, data);
  }
}
```

**Connect after login**, disconnect on logout. Reconnect with new token after refresh.

---

## 2. Auto-joined rooms (server-side)

On connect, server joins socket to:

| Room | Purpose |
|------|---------|
| `org:{orgId}` | Org-wide events (channel created) |
| `user:{userId}` | Personal notifications, task assigned |
| `manager:{userId}` | Manager-only events (if role qualifies) |
| `channel:{channelId}` | Per channel membership |

---

## 3. Client → server emits

| Event | Payload | When |
|-------|---------|------|
| `channel:join` | `{ "channelId": "uuid" }` | Open chat screen |
| `channel:leave` | `{ "channelId": "uuid" }` | Leave chat screen |
| `project:join` | `{ "projectId": "uuid" }` | Open kanban board |
| `project:leave` | `{ "projectId": "uuid" }` | Leave kanban |
| `typing:start` | `{ "channelId": "uuid" }` | User typing in chat |
| `typing:stop` | `{ "channelId": "uuid" }` | Stop typing |
| `message:read` | `{ "channelId": "uuid" }` | Mark channel read |
| `screen-share:start` | `{ "roomId", "channelId" }` | Voice screen share |
| `screen-share:stop` | `{ "roomId", "channelId" }` | Stop screen share |

---

## 4. Server → client events

### Chat (`channel:{channelId}`)

| Event | Payload | Action |
|-------|---------|--------|
| `message:new` | `{ message, channelId }` | Append to chat list |
| `message:edited` | `{ messageId, content, editedAt }` | Update message |
| `message:deleted` | `{ messageId }` | Remove or show deleted |
| `message:reaction` | `{ messageId, reactions }` | Update emoji row |
| `user:typing` | `{ userId, channelId, isTyping }` | Show typing indicator |
| `mention:new` | `{ message, channelId, fromUser }` | Banner + notification |
| `channel:created` | `{ channel }` | Refresh channel list |
| `channel:updated` | `{ channelId, channel }` | Update channel tile |
| `channel:archived` | `{ channelId }` | Remove from list |
| `member:added` | `{ userId, role }` | Refresh members |
| `member:removed` | `{ userId }` | Refresh members |

### Voice (`channel:{channelId}`)

| Event | Payload |
|-------|---------|
| `voice:room_created` | `{ room, channelId, createdBy }` |
| `voice:user_joined` | `{ userId, roomId, userName? }` |
| `voice:user_left` | `{ userId, roomId }` |
| `voice:room_ended` | `{ roomId }` |
| `voice:user_muted` | `{ userId, roomId, isMuted }` |
| `voice:screen_share_started` | `{ userId, roomId }` |
| `voice:screen_share_stopped` | `{ userId, roomId }` |

### Tasks (`project:{projectId}`)

| Event | Payload |
|-------|---------|
| `issue:created` | `{ issueId, key, projectId, orgId, createdBy }` |
| `issue:updated` | `{ issueId, projectId, orgId, userId }` |
| `issue:assignee_changed` | `{ issueId, projectId, ... }` |
| `issue:deleted` | `{ projectId, issueId }` |
| `issue:commented` | `{ projectId, ... }` |
| `issue:ranked` | `{ issueId, newRank, sprintId }` |
| `sprint:started` | `{ projectId, ... }` |
| `sprint:completed` | `{ projectId, ... }` |
| `task:status_changed` | `{ projectId, ... }` |

### Personal (`user:{userId}`)

| Event | Payload |
|-------|---------|
| `notification:new` | Full notification object |
| `task:assigned` | `{ taskId, assigneeId, projectId, orgId, assignedBy }` |
| `task:comment_added` | Legacy productivity event |

---

## 5. Flutter integration pattern

```dart
class ChatRealtimeController {
  ChatRealtimeController(this._socket, this._channelId);

  final SocketService _socket;
  final String _channelId;

  void subscribe() {
    _socket.emit('channel:join', {'channelId': _channelId});
    _socket.on('message:new', _onNewMessage);
    _socket.on('message:edited', _onEdited);
    _socket.on('user:typing', _onTyping);
  }

  void dispose() {
    _socket.emit('channel:leave', {'channelId': _channelId});
    // off listeners
  }
}
```

Use Riverpod `AutoDisposeNotifier` — subscribe in `build`, cleanup in `onDispose`.

---

## 6. Connection errors

Server emits `error` event:

| code | Action |
|------|--------|
| `UNAUTHORIZED` | Refresh token or logout |
| `RATE_LIMITED` | Back off reconnect |
| `INTERNAL_ERROR` | Retry with exponential backoff |

---

## 7. Lifecycle

| App state | Behavior |
|-----------|----------|
| Foreground | Maintain WS connection |
| Background | Keep connection (iOS: use background modes sparingly) |
| Logout | `disconnect()` |
| Token refresh | Reconnect with new token |
| Org switch | Disconnect → new login → reconnect |

---

## 8. Not delivered via WebSocket

These use REST polling or push only:

- Meeting status changes
- Billing updates
- Full task detail (listen to `issue:updated`, then `GET /tasks/:id` for full payload)

---

## 9. OpenAPI

WS gateway Swagger: `GET {wsUrl}/api/docs-json`
