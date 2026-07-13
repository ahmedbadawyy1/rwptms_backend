# comm-svc — Flutter Mobile Integration

Team chat: channels, direct messages, threads, reactions, and voice (LiveKit).

**Gateway prefix:** `/v1/channels`, `/v1/messages`, `/v1/voice`  
**Entitlements:** `core.chat`, `collab.voice`  
**Auth:** Bearer JWT + Socket.IO for real-time

---

## 1. Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `ChannelListScreen` | `/chat` | `GET /channels` |
| `ChatScreen` | `/chat/:channelId` | messages CRUD |
| `NewDmScreen` | `/chat/new` | `GET /users/org-peers`, `GET /channels/dm/:userId` |
| `ThreadScreen` | `/chat/:id/thread/:msgId` | `GET /messages/:id/replies` |
| `VoiceRoomSheet` | bottom sheet | voice join endpoints |

### UI layout

```
┌──────────┬────────────────────────────┐
│ Channels │ # engineering        🎤 📌  │
│ ──────── │                            │
│ # general│  Ahmed: Ship v1.2 today    │
│ # mobile │  Sara: LGTM ✓              │
│ @ Ahmed  │  ─── Today ───             │
│ @ Sara   │  You: On it                │
│          │ ┌──────────────────────┐   │
│          │ │ Message...      📎 ➤ │   │
│          │ └──────────────────────┘   │
└──────────┴────────────────────────────┘
```

On mobile: channel list is a drawer or separate tab; chat is full screen.

**Widgets:**

| Widget | Description |
|--------|-------------|
| `ChannelTile` | Name, last message preview, unread badge |
| `DmChannelTile` | Peer avatar + name from `peer` object |
| `MessageBubble` | Left/right aligned, reactions row, edited label |
| `MessageComposer` | TextField + attach + send; typing emit |
| `ReactionBar` | Emoji chips, tap to toggle |
| `VoicePresenceBar` | Avatars of users in voice (from WS) |
| `PinnedMessagesBanner` | Collapsible pinned list |

---

## 2. Dart models

```dart
enum ChannelType { general, team, direct, custom }

@JsonSerializable()
class Channel {
  final String id;
  final String name;
  final String slug;
  final String? description;
  final String type;
  final int unreadCount;
  final String? peerUserId;
  final ChannelPeer? peer;
  final bool isArchived;
  final bool isReadonly;

  Channel({
    required this.id,
    required this.name,
    required this.slug,
    this.description,
    required this.type,
    this.unreadCount = 0,
    this.peerUserId,
    this.peer,
    this.isArchived = false,
    this.isReadonly = false,
  });

  factory Channel.fromJson(Map<String, dynamic> json) =>
      _$ChannelFromJson(json);
}

@JsonSerializable()
class ChannelPeer {
  final String id;
  final String firstName;
  final String lastName;
  final String email;
  final String displayName;

  ChannelPeer({
    required this.id,
    required this.firstName,
    required this.lastName,
    required this.email,
    required this.displayName,
  });

  factory ChannelPeer.fromJson(Map<String, dynamic> json) =>
      _$ChannelPeerFromJson(json);
}

@JsonSerializable()
class ChatMessage {
  final String id;
  final String channelId;
  final String userId;
  final String? content;
  final String contentType;
  final String? parentId;
  final bool isEdited;
  final bool isDeleted;
  final Map<String, List<String>> reactions;
  final List<String>? mentions;
  final bool isPinned;
  final String createdAt;
  final String? editedAt;
  final List<ChatAttachment>? attachments;

  ChatMessage({
    required this.id,
    required this.channelId,
    required this.userId,
    this.content,
    required this.contentType,
    this.parentId,
    this.isEdited = false,
    this.isDeleted = false,
    this.reactions = const {},
    this.mentions,
    this.isPinned = false,
    required this.createdAt,
    this.editedAt,
    this.attachments,
  });

  factory ChatMessage.fromJson(Map<String, dynamic> json) =>
      _$ChatMessageFromJson(json);
}

@JsonSerializable()
class ChannelMessagesPage {
  final List<ChatMessage> messages;
  final String? nextCursor;

  ChannelMessagesPage({required this.messages, this.nextCursor});
  factory ChannelMessagesPage.fromJson(Map<String, dynamic> json) =>
      ChannelMessagesPage(
        messages: (json['messages'] as List)
            .map((e) => ChatMessage.fromJson(e as Map<String, dynamic>))
            .toList(),
        nextCursor: json['nextCursor'] as String?,
      );
}

@JsonSerializable()
class VoiceJoinResponse {
  final String livekitToken;
  final String livekitWsUrl;
  final List<String> leftRoomIds;

  VoiceJoinResponse({
    required this.livekitToken,
    required this.livekitWsUrl,
    this.leftRoomIds = const [],
  });

  factory VoiceJoinResponse.fromJson(Map<String, dynamic> json) =>
      _$VoiceJoinResponseFromJson(json);
}
```

---

## 3. API service

```dart
class CommApi {
  CommApi(this._client);
  final ApiClient _client;

  Future<List<Channel>> listChannels() => _client.get(
        '/channels',
        parser: (json) => (json as List)
            .map((e) => Channel.fromJson(e as Map<String, dynamic>))
            .toList(),
      );

  Future<Channel> getOrCreateDm(String targetUserId) => _client.get(
        '/channels/dm/$targetUserId',
        parser: (json) => Channel.fromJson(json as Map<String, dynamic>),
      );

  Future<ChannelMessagesPage> messages(
    String channelId, {
    String? cursor,
    int limit = 50,
  }) =>
      _client.get(
        '/channels/$channelId/messages',
        query: {
          if (cursor != null) 'cursor': cursor,
          'limit': limit,
        },
        parser: (json) =>
            ChannelMessagesPage.fromJson(json as Map<String, dynamic>),
      );

  Future<ChatMessage> sendMessage(
    String channelId, {
    required String content,
    String? parentId,
    List<String>? mentions,
  }) =>
      _client.post(
        '/channels/$channelId/messages',
        body: {
          'content': content,
          if (parentId != null) 'parentId': parentId,
          if (mentions != null) 'mentions': mentions,
        },
        parser: (json) => ChatMessage.fromJson(json as Map<String, dynamic>),
      );

  Future<void> markRead(String channelId) => _client.post(
        '/channels/$channelId/read',
        body: {},
        parser: (_) => null,
      );

  Future<VoiceJoinResponse> joinVoice(String roomId) => _client.post(
        '/voice/$roomId/join',
        body: {},
        parser: (json) =>
            VoiceJoinResponse.fromJson(json as Map<String, dynamic>),
      );
}
```

---

## 4. Endpoints — request / response

### GET `/channels`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "channel-uuid",
      "organizationId": "org-uuid",
      "name": "engineering",
      "slug": "engineering",
      "description": "Dev team",
      "type": "team",
      "unreadCount": 3,
      "isReadonly": false,
      "isArchived": false,
      "createdAt": "2026-01-01T00:00:00.000Z",
      "updatedAt": "2026-07-09T00:00:00.000Z"
    },
    {
      "id": "dm-uuid",
      "name": "Ahmed Badawy",
      "type": "direct",
      "peerUserId": "user-uuid",
      "peer": {
        "id": "user-uuid",
        "firstName": "Ahmed",
        "lastName": "Badawy",
        "email": "ahmed@acme.com",
        "displayName": "Ahmed Badawy"
      },
      "unreadCount": 1
    }
  ]
}
```

### GET `/channels/:id/messages?limit=50`

**Response:**

```json
{
  "success": true,
  "data": {
    "messages": [
      {
        "id": "msg-uuid",
        "channelId": "channel-uuid",
        "userId": "user-uuid",
        "content": "Ship v1.2 today",
        "contentType": "text",
        "parentId": null,
        "isEdited": false,
        "isDeleted": false,
        "reactions": { "👍": ["user-uuid-2"] },
        "mentions": [],
        "isPinned": false,
        "createdAt": "2026-07-09T10:00:00.000Z",
        "editedAt": null
      }
    ],
    "nextCursor": "2026-07-08T15:30:00.000Z"
  }
}
```

Load older: `?cursor={nextCursor}&limit=50`

### POST `/channels/:id/messages`

**Request:**

```json
{
  "content": "On it!",
  "parentId": null,
  "mentions": ["user-uuid"]
}
```

### POST `/channels/:id/messages/upload`

**Request:** `multipart/form-data`, field `file`, optional `parentId`

### POST `/messages/:id/reactions`

**Request:**

```json
{ "emoji": "👍" }
```

**Response:**

```json
{
  "success": true,
  "data": {
    "reactions": { "👍": ["user-uuid", "user-uuid-2"] }
  }
}
```

### POST `/voice/:roomId/join`

**Response:**

```json
{
  "success": true,
  "data": {
    "livekitToken": "eyJhbG...",
    "livekitWsUrl": "wss://livekit.example.com",
    "leftRoomIds": ["previous-room-uuid"]
  }
}
```

Connect with `livekit_client` package using token + URL.

---

## 5. Real-time (Socket.IO)

On `ChatScreen` open:

```dart
socket.emit('channel:join', {'channelId': channelId});
socket.on('message:new', (data) => addMessage(data['message']));
socket.on('message:edited', updateMessage);
socket.on('message:deleted', removeMessage);
socket.on('user:typing', showTypingIndicator);
```

Client emits:

```dart
socket.emit('typing:start', {'channelId': channelId});
socket.emit('typing:stop', {'channelId': channelId});
socket.emit('message:read', {'channelId': channelId});
```

Voice events: `voice:user_joined`, `voice:user_left`, `voice:room_ended`

See [ws-gateway.md](./ws-gateway.md).

---

## 6. Voice UI (LiveKit)

```dart
// After joinVoice()
final room = Room();
await room.connect(
  joinResponse.livekitWsUrl,
  joinResponse.livekitToken,
);
// Show participant tiles, mute button, leave → POST /voice/:roomId/leave
```

**Floating voice bar** when in call: minimize chat, show waveform + leave button.
