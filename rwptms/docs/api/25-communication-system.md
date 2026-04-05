# Communication System — Specification & Implementation Guide

> **Version:** 1.0 — APPROVED  
> **Backend:** NestJS v10 Microservices  
> **Realtime:** Socket.io + Livekit  
> **Storage:** PostgreSQL + Redis + MinIO / S3  
> **Date:** March 2026

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [Technology Stack](#2-technology-stack)
3. [Database Schema — `rwptms_comm`](#3-database-schema)
4. [NATS Message Patterns — `comm-svc`](#4-nats-message-patterns)
5. [WebSocket Events — `ws-gateway` Extension](#5-websocket-events)
6. [Voice & Video — Livekit Integration](#6-voice--video-livekit-integration)
7. [HTTP API Endpoints (via Gateway)](#7-http-api-endpoints)
8. [Automatic Channel Creation Rules](#8-automatic-channel-creation-rules)
9. [Permissions Matrix](#9-permissions-matrix)
10. [Implementation Tasks](#10-implementation-tasks)
11. [Database Migration](#11-database-migration)
12. [Implementation Summary](#12-implementation-summary)

---

## 1. System Overview

RWPTMS includes a fully integrated communication layer — a Discord-equivalent built directly into the productivity platform. Every organization gets a `#general` channel visible to all members. Each team automatically receives its own private channel. Managers can create custom channels. Voice rooms enable real-time audio/video meetings without leaving the platform.

**Replaces:**
- Slack / Teams — for text chat
- Zoom / Google Meet — for voice and video calls
- WhatsApp groups — for informal team communication
- Email threads — for project discussions

### 1.1 Channel Types

| Channel Type | Scope | Who Can See | Auto-Created? |
|---|---|---|---|
| `#general` | Entire organization | All members | Yes — on org creation |
| `#announcements` | Entire organization | All members (read-only for employees) | Yes — on org creation |
| `#team-{name}` | One team | Team members + managers | Yes — when team is created |
| Custom channels | Defined by admin | Invited members | No — created manually by admin/manager |
| Direct Messages | Two users | Only those two users | On first DM sent |
| Voice rooms | Any channel | Channel members | Created inside any channel |

### 1.2 Feature Matrix

| Feature | General | Team | DM | Custom |
|---|---|---|---|---|
| Text messaging | ✓ | ✓ | ✓ | ✓ |
| File / image sharing | ✓ | ✓ | ✓ | ✓ |
| Message reactions (emoji) | ✓ | ✓ | ✓ | ✓ |
| Threaded replies | ✓ | ✓ | ✓ | ✓ |
| Pinned messages | ✓ | ✓ | — | ✓ |
| Voice rooms (audio) | ✓ | ✓ | ✓ | ✓ |
| Screen share | Manager only | Manager only | ✓ | Manager only |
| Video calls | — | ✓ | ✓ | ✓ |
| Message search | ✓ | ✓ | ✓ | ✓ |
| Mention @user | ✓ | ✓ | N/A | ✓ |
| Task creation from message | ✓ | ✓ | — | ✓ |

---

## 2. Technology Stack

All technologies are 100% free, open-source, and self-hostable. No per-seat licensing fees.

### 2.1 Text Chat — Socket.io (Already in Stack)

Text messaging is already ~90% built. The `ws-gateway` microservice already handles Socket.io rooms. The communication system adds new event types and a new database schema to the existing infrastructure.

**Why no new service is needed for text chat:**
- `ws-gateway` already manages `org:{orgId}` and `user:{userId}` rooms
- Socket.io already handles real-time delivery to all room members
- Redis already used for pub/sub — message fan-out is free
- Only new pieces: channel database tables + message persistence API

### 2.2 Voice & Video — Livekit (Recommended)

Livekit is an open-source, production-grade WebRTC server written in Go.

| Property | Details |
|---|---|
| License | Apache 2.0 — completely free, no seat fees |
| Language | Go — extremely low memory, runs on 1 GB RAM for small orgs |
| Protocol | WebRTC with SFU (Selective Forwarding Unit) — scales to 1,000+ participants |
| Client SDKs | JavaScript, Flutter, iOS, Android, React Native — all free |
| Features | Voice, video, screen share, recording, data channels, E2E encryption |
| Docker image | `livekit/livekit-server` — runs in existing `docker-compose` |
| Ports | `7880` (HTTP), `7881` (TURN/TLS), `50000–60000` UDP (WebRTC) |
| NestJS SDK | `@livekit/livekit-server-sdk` — generates room tokens, manages rooms via API |

### 2.3 Alternative: Mediasoup

Mediasoup is a lower-level option offering more control at the cost of more setup effort. Recommended only for teams with WebRTC experience.

| Comparison | Livekit | Mediasoup |
|---|---|---|
| Ease of setup | Very easy — single Docker container | Moderate — Node.js library, build-your-own server |
| Control | Good — API-driven | Full — direct media handling |
| Recording | Built-in | Manual — need to add egress |
| Best for | Standard use cases | Custom media processing |
| Recommendation | **Use this** | Only if Livekit does not fit |

### 2.4 Message Storage — New `comm-svc` Microservice

Add a new `comm-svc` microservice to the existing NestJS monorepo. It owns its own PostgreSQL database (`rwptms_comm`) and handles all channel/message persistence.

```
apps/
└── comm-svc/                     # NEW — port 3012
    └── src/
        ├── entities/
        │   ├── channel.entity.ts
        │   ├── channel-member.entity.ts
        │   ├── message.entity.ts
        │   ├── message-attachment.entity.ts
        │   └── voice-room.entity.ts
        ├── services/
        │   ├── channel.service.ts
        │   ├── message.service.ts
        │   └── voice.service.ts      # Livekit token generation
        ├── comm.controller.ts        # NATS message patterns
        └── comm.module.ts

database: rwptms_comm               # port 5443
```

---

## 3. Database Schema

Database: `rwptms_comm`

### 3.1 `channels` table

```sql
CREATE TYPE channel_type AS ENUM ('general', 'team', 'direct', 'custom');

CREATE TABLE channels (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id),
  name            VARCHAR(80) NOT NULL,
  slug            VARCHAR(80) NOT NULL,   -- URL-safe: #general, #team-backend
  description     TEXT,
  type            channel_type NOT NULL,
  team_id         UUID REFERENCES teams(id),  -- NULL for general/custom
  is_readonly     BOOLEAN DEFAULT false,       -- true for #announcements
  is_archived     BOOLEAN DEFAULT false,
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ DEFAULT now(),
  updated_at      TIMESTAMPTZ DEFAULT now(),
  UNIQUE(organization_id, slug)
);
```

### 3.2 `channel_members` table

```sql
CREATE TABLE channel_members (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id  UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL,
  role        VARCHAR(20) DEFAULT 'member',    -- 'owner' | 'member'
  last_read_at TIMESTAMPTZ DEFAULT now(),       -- for unread count
  is_muted    BOOLEAN DEFAULT false,
  joined_at   TIMESTAMPTZ DEFAULT now(),
  UNIQUE(channel_id, user_id)
);

CREATE INDEX idx_channel_members_user    ON channel_members(user_id);
CREATE INDEX idx_channel_members_channel ON channel_members(channel_id);
```

### 3.3 `messages` table

```sql
CREATE TABLE messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL,
  organization_id UUID NOT NULL,
  content         TEXT,                               -- null if attachment-only
  content_type    VARCHAR(20) DEFAULT 'text',         -- 'text' | 'system' | 'file'
  parent_id       UUID REFERENCES messages(id),       -- for threaded replies
  is_edited       BOOLEAN DEFAULT false,
  is_deleted      BOOLEAN DEFAULT false,              -- soft delete
  reactions       JSONB DEFAULT '{}',                 -- { 'emoji': ['userId1', 'userId2'] }
  mentions        UUID[],                             -- mentioned user IDs
  created_at      TIMESTAMPTZ DEFAULT now(),
  edited_at       TIMESTAMPTZ
);

CREATE INDEX idx_messages_channel  ON messages(channel_id, created_at DESC);
CREATE INDEX idx_messages_parent   ON messages(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX idx_messages_search   ON messages USING GIN(to_tsvector('english', content));
CREATE INDEX idx_messages_mentions ON messages USING GIN(mentions);
```

### 3.4 `message_attachments` table

```sql
CREATE TABLE message_attachments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id   UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  file_name    VARCHAR(255) NOT NULL,
  file_size    BIGINT,
  file_type    VARCHAR(100),     -- MIME type
  storage_path VARCHAR(500),     -- S3/MinIO path
  thumbnail    VARCHAR(500),     -- for images
  created_at   TIMESTAMPTZ DEFAULT now()
);
```

### 3.5 `voice_rooms` & `voice_participants` tables

```sql
CREATE TABLE voice_rooms (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id       UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name             VARCHAR(80) NOT NULL,
  livekit_room     VARCHAR(120) UNIQUE,  -- Livekit room name
  is_active        BOOLEAN DEFAULT true,
  max_participants INT DEFAULT 50,
  created_by       UUID NOT NULL,
  created_at       TIMESTAMPTZ DEFAULT now(),
  ended_at         TIMESTAMPTZ
);

CREATE TABLE voice_participants (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id   UUID NOT NULL REFERENCES voice_rooms(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL,
  joined_at TIMESTAMPTZ DEFAULT now(),
  left_at   TIMESTAMPTZ,
  is_muted  BOOLEAN DEFAULT false,
  is_video  BOOLEAN DEFAULT false
);
```

---

## 4. NATS Message Patterns

All communication API calls go through the existing API Gateway and are routed to `comm-svc` via NATS, exactly like every other microservice.

### 4.1 Channel Management

| NATS Pattern | Called By | Returns |
|---|---|---|
| `comm.channel.list` | `GET /channels` | `Channel[]` with unread counts |
| `comm.channel.create` | `POST /channels` | `Channel` |
| `comm.channel.get` | `GET /channels/:id` | `Channel` with members |
| `comm.channel.update` | `PUT /channels/:id` | Updated `Channel` |
| `comm.channel.archive` | `DELETE /channels/:id` | `{ success: true }` |
| `comm.channel.add_member` | `POST /channels/:id/members` | `ChannelMember` |
| `comm.channel.remove_member` | `DELETE /channels/:id/members/:userId` | `{ success: true }` |
| `comm.channel.mark_read` | `POST /channels/:id/read` | `{ unread: 0 }` |

### 4.2 Messages

| NATS Pattern | Called By | Returns |
|---|---|---|
| `comm.message.send` | `POST /channels/:id/messages` | `Message` + `attachments` |
| `comm.message.list` | `GET /channels/:id/messages` | `Message[]` paginated + `attachments` per row |
| `comm.message.thread_replies` | `GET /messages/:id/replies` | `Message[]` (thread, ASC) + `attachments` |
| `comm.message.upload` | `POST /channels/:id/messages/upload` | `Message` + `attachments` |
| `comm.message.get_attachment` | `GET /messages/:mid/attachments/:aid/download` | stream |
| `comm.message.edit` | `PUT /messages/:id` | Updated `Message` |
| `comm.message.delete` | `DELETE /messages/:id` | `{ success: true }` |
| `comm.message.react` | `POST /messages/:id/reactions` | Updated `reactions {}` |
| `comm.message.pin` | `POST /messages/:id/pin` | `{ pinned: true }` |
| `comm.message.search` | `GET /messages/search?q=` | `Message[]` matching |

### 4.3 Voice Rooms

| NATS Pattern | Called By | Returns |
|---|---|---|
| `comm.voice.create_room` | `POST /channels/:id/voice` | `{ roomId, livekitToken }` |
| `comm.voice.join` | `POST /voice/:roomId/join` | `{ livekitToken, wsUrl }` |
| `comm.voice.leave` | `POST /voice/:roomId/leave` | `{ success: true }` |
| `comm.voice.end_room` | `DELETE /voice/:roomId` | `{ success: true }` |
| `comm.voice.list_participants` | `GET /voice/:roomId/participants` | `Participant[]` |

---

## 5. WebSocket Events

The existing `ws-gateway` (port 3011) handles all real-time events. Add these new event types to the existing `events.controller.ts`. No new WebSocket server is needed.

### 5.1 Text Chat Events (Server → Client)

| Socket.io Event | Broadcast To | Payload |
|---|---|---|
| `message:new` | `channel:{channelId}` | `{ message, channelId }` |
| `message:edited` | `channel:{channelId}` | `{ messageId, content, editedAt }` |
| `message:deleted` | `channel:{channelId}` | `{ messageId }` |
| `message:reaction` | `channel:{channelId}` | `{ messageId, reactions }` |
| `channel:new` | `org:{orgId}` | `{ channel }` |
| `channel:updated` | `channel:{channelId}` | `{ channel }` |
| `user:typing` | `channel:{channelId}` | `{ userId, channelId, isTyping }` |
| `mention:new` | `user:{userId}` | `{ message, channelId, fromUser }` |
| `dm:new` | `user:{userId}` | `{ message, fromUserId }` |

### 5.2 Voice Events (Server → Client)

| Socket.io Event | Broadcast To | Payload |
|---|---|---|
| `voice:room_created` | `channel:{channelId}` | `{ room, channelId, createdBy }` |
| `voice:user_joined` | `channel:{channelId}` | `{ userId, roomId, user }` |
| `voice:user_left` | `channel:{channelId}` | `{ userId, roomId }` |
| `voice:room_ended` | `channel:{channelId}` | `{ roomId }` |
| `voice:user_muted` | `channel:{channelId}` | `{ userId, isMuted }` |

### 5.3 Client → Server Events

| Client Event | Purpose |
|---|---|
| `typing:start` | User started typing — broadcasts `user:typing` to channel room |
| `typing:stop` | User stopped typing — clears typing indicator |
| `channel:join` | Join a channel room to receive messages (on page open) |
| `channel:leave` | Leave a channel room (on page close/navigation) |
| `message:read` | Mark messages as read — updates `last_read_at` in DB |

**Channel room pattern:**  
When a user opens a channel, the client joins the Socket.io room: `channel:{channelId}`  
This follows the same pattern as `project:{projectId}` already used in `ws-gateway`.

The server tracks which channels each user has joined in Redis:
```
SET user_channels:{userId}  [ channelId1, channelId2, ... ]
```

On connection: user automatically joins their team channels + `#general` + any custom channels they are a member of.

---

## 6. Voice & Video — Livekit Integration

### 6.1 How Livekit Works with the System

Livekit runs as a separate Docker container alongside existing services. It handles all WebRTC media (audio/video streams). The NestJS backend only generates access tokens. The client connects directly to Livekit for media — no audio/video ever passes through the NestJS backend.

| Step | Actor | Action |
|---|---|---|
| 1 | User clicks "Join Voice" | Client calls `POST /voice/:roomId/join` |
| 2 | `comm-svc` backend | Generates Livekit access token with room + identity |
| 3 | Backend returns | `{ livekitToken, livekitWsUrl }` to client |
| 4 | Client connects | Uses `@livekit/client` SDK to connect directly to Livekit with the token |
| 5 | Media flows | Audio/video streams between participants via Livekit SFU — zero NestJS involvement |
| 6 | User joins event | Livekit webhooks back to `comm-svc` to update `voice_participants` table |

### 6.2 Token Generation in `comm-svc`

```typescript
// apps/comm-svc/src/services/voice.service.ts
import { AccessToken } from '@livekit/livekit-server-sdk';

async joinVoiceRoom(roomId: string, userId: string, userName: string) {
  const room = await this.voiceRoomRepo.findOne({ where: { id: roomId } });

  const at = new AccessToken(
    process.env.LIVEKIT_API_KEY,
    process.env.LIVEKIT_API_SECRET,
    { identity: userId, name: userName },
  );

  at.addGrant({
    room: room.livekitRoom,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  });

  return {
    livekitToken: await at.toJwt(),
    livekitWsUrl: process.env.LIVEKIT_WS_URL,
  };
}
```

### 6.3 Docker Compose Addition

```yaml
# Add to docker-compose.yml
livekit:
  image: livekit/livekit-server:latest
  ports:
    - '7880:7880'               # HTTP API + WebSocket
    - '7881:7881/tcp'           # TURN TLS
    - '7882:7882/udp'           # TURN UDP
    - '50000-60000:50000-60000/udp'  # WebRTC media ports
  environment:
    - LIVEKIT_CONFIG=/livekit.yaml
  volumes:
    - ./livekit.yaml:/livekit.yaml
  networks:
    - rwptms_network
```

```yaml
# livekit.yaml
port: 7880
rtc:
  port_range_start: 50000
  port_range_end: 60000
  use_external_ip: true
keys:
  devkey: 'your-livekit-api-secret-here'
webhook:
  api_key: devkey
  urls:
    - 'http://comm-svc:3012/livekit/webhook'
```

### 6.4 Environment Variables

```bash
# .env additions for comm-svc

# Livekit
LIVEKIT_API_KEY=devkey
LIVEKIT_API_SECRET=your-secret-here   # generate: openssl rand -hex 32
LIVEKIT_WS_URL=wss://your-domain.com:7881
LIVEKIT_HTTP_URL=http://livekit:7880  # internal Docker network

# comm-svc database
COMM_DB_HOST=localhost
COMM_DB_PORT=5443
COMM_DB_NAME=rwptms_comm
COMM_DB_USER=postgres
COMM_DB_PASS=postgres
```

---

## 7. HTTP API Endpoints

All endpoints are prefixed with `/api/v1/` and pass through the existing API Gateway with JWT auth and RBAC.

### 7.1 Channel Endpoints

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/channels` | List all channels the user has access to | JWT |
| `POST` | `/channels` | Create a custom channel | Manager |
| `GET` | `/channels/:id` | Get channel detail with members | JWT (member) |
| `PUT` | `/channels/:id` | Update channel name/description | Manager |
| `DELETE` | `/channels/:id` | Archive channel | Org Admin |
| `POST` | `/channels/:id/members` | Add user to channel | Manager |
| `DELETE` | `/channels/:id/members/:userId` | Remove user from channel | Manager |
| `POST` | `/channels/:id/read` | Mark channel as read | JWT |

### 7.2 Message Endpoints

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `GET` | `/channels/:id/messages` | Get messages (paginated, cursor-based; top-level only) | JWT (member) |
| `POST` | `/channels/:id/messages` | Send a message (optional `parentId` = root message id for a reply) | JWT (member) |
| `GET` | `/messages/:id/replies` | List replies for a thread (parent must be top-level) | JWT (member) |
| `POST` | `/channels/:id/messages/upload` | Upload file(s) as multipart (`file`, optional `parentId`) — see comm frontend doc §4.2 | JWT (member) |
| `GET` | `/messages/:messageId/attachments/:attachmentId/download` | Download chat attachment | JWT (member) |
| `PUT` | `/messages/:id` | Edit own message | JWT (author) |
| `DELETE` | `/messages/:id` | Delete own message (or manager) | JWT |
| `POST` | `/messages/:id/reactions` | Add/remove emoji reaction | JWT |
| `POST` | `/messages/:id/pin` | Pin message in channel | Manager |
| `GET` | `/messages/search` | Search messages across channels | JWT |
| `GET` | `/channels/:id/pinned` | Get pinned messages in channel | JWT (member) |

### 7.3 Voice Endpoints

| Method | Endpoint | Description | Auth |
|---|---|---|---|
| `POST` | `/channels/:id/voice` | Create voice room in channel | JWT (member) |
| `POST` | `/voice/:roomId/join` | Get Livekit token to join room | JWT (member) |
| `POST` | `/voice/:roomId/leave` | Leave voice room | JWT |
| `DELETE` | `/voice/:roomId` | End voice room | Manager |
| `GET` | `/voice/:roomId/participants` | List current participants | JWT (member) |
| `POST` | `/voice/dm/:userId` | Start a DM voice call with a user | JWT |

---

## 8. Automatic Channel Creation Rules

Channels are created automatically via NATS event listeners in `comm-svc`. No manual action is required.

| When this happens | `comm-svc` listens to | Creates / modifies |
|---|---|---|
| New organization registered | `user.registered` | `#general` (all members) + `#announcements` (admin writes only) |
| New team created | `team.created` | `#team-{teamName}` — auto-adds all team members |
| User added to team | `team.member_added` | Adds user to the team's channel as member |
| User removed from team | `team.member_removed` | Removes user from team channel; message history retained |
| User deactivated | `user.deactivated` | Removes from all channels; marks as inactive in members table |
| Team deleted | `team.deleted` | Archives team channel; removes all members |

### 8.1 NATS Event Listeners in `comm-svc`

```typescript
// apps/comm-svc/src/comm.controller.ts

@EventPattern('user.registered')
async onOrgCreated(@Payload() event: { orgId: string; userId: string }) {
  await this.channelService.createSystemChannel({
    orgId: event.orgId,
    name: 'general',
    type: 'general',
    createdBy: event.userId,
  });

  await this.channelService.createSystemChannel({
    orgId: event.orgId,
    name: 'announcements',
    type: 'general',
    isReadonly: true,
    createdBy: event.userId,
  });
}

@EventPattern('team.created')
async onTeamCreated(
  @Payload() event: { teamId: string; teamName: string; orgId: string; memberIds: string[] },
) {
  const channel = await this.channelService.createSystemChannel({
    orgId: event.orgId,
    name: `team-${event.teamName.toLowerCase().replace(/\s+/g, '-')}`,
    type: 'team',
    teamId: event.teamId,
  });

  for (const userId of event.memberIds) {
    await this.channelService.addMember(channel.id, userId);
  }
}
```

---

## 9. Permissions Matrix

| Action | Super Admin | Org Admin | Manager | Employee |
|---|---|---|---|---|
| Send message in `#general` | ✓ | ✓ | ✓ | ✓ |
| Send message in `#announcements` | ✓ | ✓ | — | — |
| Send message in team channel | ✓ | ✓ | ✓ | Own team only |
| Create custom channel | ✓ | ✓ | ✓ | — |
| Add member to channel | ✓ | ✓ | ✓ | — |
| Delete any message | ✓ | ✓ | In team only | Own only |
| Edit message | ✓ | Own only | Own only | Own only |
| Pin message | ✓ | ✓ | ✓ | — |
| Archive channel | ✓ | ✓ | — | — |
| Create voice room | ✓ | ✓ | ✓ | ✓ |
| End voice room early | ✓ | ✓ | Own only | — |
| Share screen in voice | ✓ | ✓ | ✓ | ✓ |
| Start DM with anyone | ✓ | ✓ | ✓ | Same org only |
| Search all messages | ✓ | Org-wide | Team-wide | Own channels |
| Upload files | ✓ | ✓ | ✓ | ✓ (10 MB limit) |

---

## 10. Implementation Tasks

Complete each task fully before starting the next. Estimated total: **~8.5 days**.

**Recommended build order:**
1. Task 01 — `comm-svc` scaffold + database (1 day)
2. Task 02 — Channel + message service + NATS patterns (2 days)
3. Task 04 — Gateway controllers (0.5 day)
4. Task 05 — `ws-gateway` events (0.5 day)
5. Task 06 — React web UI — text chat first (3 days)
6. Task 03 — Livekit voice rooms (1.5 days)

---

### Task 01 — `comm-svc`: Scaffold & Database

**Estimated effort:** 1 day

**Objective:** Create the `comm-svc` microservice and provision all database entities and migrations.

**Steps:**

1. Generate the new application:
   ```bash
   nest generate app comm-svc
   ```

2. Configure the service:
   - Port: `3012`
   - Database: `rwptms_comm` on PostgreSQL port `5443`

3. Create all TypeORM entities from [Section 3](#3-database-schema):
   - `Channel` entity (with `channel_type` enum)
   - `ChannelMember` entity (with `last_read_at` for unread count)
   - `Message` entity (with `reactions` JSONB and `mentions` UUID[])
   - `MessageAttachment` entity
   - `VoiceRoom` entity
   - `VoiceParticipant` entity

4. Create a TypeORM migration that includes:
   - All 6 tables with correct column types
   - All indexes defined in [Section 3](#3-database-schema)
   - `UNIQUE(organization_id, slug)` constraint on `channels`

5. Register the service:
   - Add NATS transport to `comm.module.ts`
   - Add `comm-svc` to `nest-cli.json`
   - Add `comm-svc` dev script to root `package.json`

6. Add all `COMM_DB_*` and `LIVEKIT_*` env vars to `.env.example`

**Acceptance criteria:**
- `pnpm run start:dev comm-svc` starts without errors
- TypeORM migration runs cleanly against `rwptms_comm`
- All entities are reflected in the database schema

---

### Task 02 — `comm-svc`: Channel & Message Service

**Estimated effort:** 2 days

**Objective:** Implement the complete channel and message persistence layer, all NATS message handlers, and auto-channel creation event listeners.

**`channel.service.ts` methods:**

| Method | Description |
|---|---|
| `createSystemChannel(dto)` | Internal — called by NATS event listeners |
| `listChannels(userId, orgId)` | Returns channels with unread counts (`COUNT(messages WHERE created_at > last_read_at)`) |
| `getChannel(id, userId)` | Returns channel; asserts caller is a member |
| `addMember(channelId, userId)` | Inserts a `ChannelMember` record |
| `removeMember(channelId, userId)` | Removes a `ChannelMember` record |
| `markRead(channelId, userId)` | Updates `last_read_at = now()` |

**`message.service.ts` methods:**

| Method | Description |
|---|---|
| `sendMessage(dto)` | Inserts message; emits `message:new` Socket.io event via NATS to `ws-gateway` |
| `listMessages(channelId, cursor, limit = 50)` | Cursor-based pagination: `WHERE created_at < :cursor ORDER BY created_at DESC LIMIT 50` — return in reverse order so client renders oldest at top |
| `editMessage(id, userId, content)` | Updates `content` and sets `is_edited = true`, `edited_at = now()` |
| `deleteMessage(id, userId, role)` | Soft delete: sets `is_deleted = true` |
| `addReaction(messageId, userId, emoji)` | Toggles reaction in JSONB: `{ '👍': ['userId1', 'userId2'] }` — if `userId` already in array, remove; otherwise add |
| `searchMessages(orgId, userId, query, channelId?)` | PostgreSQL full-text: `WHERE to_tsvector(content) @@ plainto_tsquery(:q)` |

**Also implement:**
- All NATS message patterns from [Section 4](#4-nats-message-patterns)
- All NATS event listeners from [Section 8](#8-automatic-channel-creation-rules) for auto-channel creation

**Acceptance criteria:**
- All NATS patterns respond correctly to test payloads
- Unread counts are accurate per user
- Cursor-based pagination returns messages in correct order
- Reaction toggle is idempotent

---

### Task 03 — `comm-svc`: Voice Service (Livekit)

**Estimated effort:** 1.5 days

**Objective:** Integrate Livekit for voice and video rooms.

**Install dependency:**
```bash
pnpm add @livekit/livekit-server-sdk
```

**`voice.service.ts` methods:**

| Method | Description |
|---|---|
| `createRoom(channelId, name, createdBy)` | Generate unique Livekit room name `rwptms-{orgId}-{uuid}`; insert `VoiceRoom`; emit `voice:room_created` via `ws-gateway` |
| `joinRoom(roomId, userId, userName, role)` | Assert room `is_active = true`; generate `AccessToken`; if `role === 'manager'` add `canPublishData: true` (for muting others); insert `VoiceParticipant`; emit `voice:user_joined`; return `{ livekitToken, livekitWsUrl }` |
| `leaveRoom(roomId, userId)` | Set `VoiceParticipant.left_at = now()`; emit `voice:user_left`; if 0 participants remain, set `is_active = false` |
| `endRoom(roomId, requesterId, role)` | Assert `role = manager` or `createdBy = requesterId`; call Livekit `DeleteRoom` API; set all participants `left_at = now()` and `is_active = false`; emit `voice:room_ended` |

**Livekit webhook handler (`POST /livekit/webhook`):**
- Receives events: `participant_joined`, `participant_left`, `room_finished`
- Updates `VoiceParticipant` records accordingly

**Infrastructure:**
- Add `livekit` container to `docker-compose.yml` (see [Section 6.3](#63-docker-compose-addition))
- Add all `LIVEKIT_*` env vars to `.env.example`

**Acceptance criteria:**
- Voice room creation returns a valid Livekit JWT
- Client can connect to Livekit directly using the token
- Participant join/leave events update the database correctly
- Webhook handler processes Livekit events without errors

---

### Task 04 — Gateway: Communication Controllers

**Estimated effort:** 0.5 day

**Objective:** Add all communication HTTP controllers to the API Gateway.

**Directory:** `apps/gateway/src/controllers/comm/`

**Controllers to create:**

| File | Covers |
|---|---|
| `channel.controller.ts` | All endpoints from [Section 7.1](#71-channel-endpoints) |
| `message.controller.ts` | All endpoints from [Section 7.2](#72-message-endpoints) |
| `voice.controller.ts` | All endpoints from [Section 7.3](#73-voice-endpoints) |

**Requirements:**
- All controllers use `@UseGuards(JwtAuthGuard, RolesGuard)`
- All NATS payloads include `{ userId, orgId }`
- Register `COMM_SERVICE` in `ClientsModule` in `gateway/app.module.ts`
- Add all `comm.*` patterns to `libs/shared/src/events/nats-patterns.constants.ts`

**DTOs to create (with `class-validator`):**

```typescript
class CreateChannelDto {
  name: string;
  description?: string;
  type?: 'general' | 'team' | 'direct' | 'custom';
  memberIds?: string[];
}

class SendMessageDto {
  content?: string;      // at least one of content or attachments required
  attachments?: string[];
}

class CreateVoiceRoomDto {
  name: string;
}
```

**Acceptance criteria:**
- All endpoints return correct HTTP status codes
- RBAC guards reject unauthorized roles with `403 Forbidden`
- DTOs validate and reject malformed request bodies

---

### Task 05 — `ws-gateway`: Add Communication Events

**Estimated effort:** 0.5 day

**Objective:** Extend `apps/ws-gateway/src/events.controller.ts` with all new communication WebSocket events from [Section 5](#5-websocket-events).

**On socket connection** (in addition to existing rooms):
- Join `channel:{channelId}` for each channel the user is a member of
- Load user's channels from `comm-svc` via NATS on connect

**NATS event handlers to add:**

```typescript
@EventPattern('comm.message.sent')
// → this.server.to(`channel:${event.channelId}`).emit('message:new', event)

@EventPattern('comm.message.edited')
// → this.server.to(`channel:${event.channelId}`).emit('message:edited', event)

@EventPattern('comm.message.deleted')
// → this.server.to(`channel:${event.channelId}`).emit('message:deleted', event)

@EventPattern('comm.message.reaction')
// → this.server.to(`channel:${event.channelId}`).emit('message:reaction', event)

@EventPattern('comm.voice.room_created')
// → this.server.to(`channel:${event.channelId}`).emit('voice:room_created', event)

@EventPattern('comm.voice.user_joined')
// → this.server.to(`channel:${event.channelId}`).emit('voice:user_joined', event)

@EventPattern('comm.voice.user_left')
// → this.server.to(`channel:${event.channelId}`).emit('voice:user_left', event)

@EventPattern('comm.voice.room_ended')
// → this.server.to(`channel:${event.channelId}`).emit('voice:room_ended', event)
```

**Client socket event handlers to add:**

```typescript
socket.on('typing:start', data => broadcast `user:typing` to channel room)
socket.on('typing:stop',  data => clear typing indicator)
socket.on('channel:join', data => socket.join(`channel:${data.channelId}`))
socket.on('message:read', data => emit `comm.channel.mark_read` to comm-svc)
```

**Acceptance criteria:**
- Messages sent via HTTP appear in the correct Socket.io channel room in real time
- Typing indicators fire and clear correctly
- Voice events propagate to all channel members

---

### Task 06 — React Web Portal: Communication UI

**Estimated effort:** 3 days

**Objective:** Build the Discord-like communication panel in the React web portal.

**Path:** `src/pages/shared/CommunicationPanel.tsx`

This is a **slide-in panel** accessible from all pages — not a separate route.

**Install dependencies:**
```bash
pnpm add @livekit/components-react @livekit/client
```

**Layout:**

```
┌────────────────────────────────────────────────────────────┐
│  Left Sidebar (200px)          │  Main Area (flex 1)        │
│                                │                            │
│  TEXT CHANNELS                 │  # channel-name  [voice]   │
│   # general                    │  ─────────────────────────  │
│   # announcements              │  [Messages list]           │
│   # team-backend          (3)  │   avatar | name | time     │
│   # team-frontend              │   message content          │
│                                │   [Thread replies indented]│
│  DIRECT MESSAGES               │   Typing: Sarah is typing… │
│   ● Sarah M.              (1)  │  ─────────────────────────  │
│   ○ Marcus K.                  │  [Message Input + send]    │
│                                │                            │
│  ┌──────────────────────────┐  │  VOICE ROOM (if active):   │
│  │ Avatar  Name  🎤  📷    │  │  [Join]  3 participants    │
│  └──────────────────────────┘  │                            │
└────────────────────────────────────────────────────────────┘
```

**Message list requirements:**
- Virtualized with `react-virtual`
- Each message: avatar, name, timestamp, content
- Hover actions: reactions bar, edit, delete, reply icons
- Thread replies indented under parent message
- Typing indicator: `"Sarah, Marcus are typing…"`

**Message input requirements:**
- TipTap rich text editor
- File upload button
- Emoji picker
- Send button (`Enter` to send, `Shift+Enter` for newline)

**Voice room (when active):**
- Banner at bottom of channel: `"Voice Room Active — 3 participants"`
- Click "Join" → `<LiveKitRoom>` from `@livekit/components-react`
- `<VideoConference />` component handles all WebRTC UI
- Floating voice HUD (similar to Discord's connected bar at bottom-left)

**State management:**

```typescript
// Zustand store — add to existing stores
interface CommStore {
  activeChannelId: string | null;
  messages: Record<string, Message[]>;       // keyed by channelId
  typingUsers: Record<string, string[]>;     // keyed by channelId
  voiceState: VoiceState | null;
}
```

- Use existing `notificationStore` for unread badge counts
- Handle `message:new`, `voice:*` events in `socket.ts`

**React Query cache keys:**

```typescript
['channels', orgId]                       // channel list with unread counts
['messages', channelId, cursor]           // paginated message history
```

**Acceptance criteria:**
- Channel list loads with accurate unread badges
- Messages load, send, edit, and delete in real time
- Reactions toggle correctly per user
- File attachments upload and display in chat
- Voice room join/leave works end-to-end with Livekit
- Screen share works for managers

---

## 11. Database Migration

Run against the `rwptms_comm` database.

```sql
-- Types
CREATE TYPE channel_type AS ENUM ('general', 'team', 'direct', 'custom');

-- Tables
CREATE TABLE channels (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL,
  name            VARCHAR(80) NOT NULL,
  slug            VARCHAR(80) NOT NULL,
  description     TEXT,
  type            channel_type NOT NULL,
  team_id         UUID,
  is_readonly     BOOLEAN DEFAULT false,
  is_archived     BOOLEAN DEFAULT false,
  created_by      UUID NOT NULL,
  created_at      TIMESTAMPTZ DEFAULT now(),
  updated_at      TIMESTAMPTZ DEFAULT now(),
  UNIQUE(organization_id, slug)
);

CREATE TABLE channel_members (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id   UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL,
  role         VARCHAR(20) DEFAULT 'member',
  last_read_at TIMESTAMPTZ DEFAULT now(),
  is_muted     BOOLEAN DEFAULT false,
  joined_at    TIMESTAMPTZ DEFAULT now(),
  UNIQUE(channel_id, user_id)
);

CREATE TABLE messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id      UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  user_id         UUID NOT NULL,
  organization_id UUID NOT NULL,
  content         TEXT,
  content_type    VARCHAR(20) DEFAULT 'text',
  parent_id       UUID REFERENCES messages(id),
  is_edited       BOOLEAN DEFAULT false,
  is_deleted      BOOLEAN DEFAULT false,
  reactions       JSONB DEFAULT '{}',
  mentions        UUID[],
  created_at      TIMESTAMPTZ DEFAULT now(),
  edited_at       TIMESTAMPTZ
);

CREATE TABLE message_attachments (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  message_id   UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  file_name    VARCHAR(255) NOT NULL,
  file_size    BIGINT,
  file_type    VARCHAR(100),
  storage_path VARCHAR(500),
  thumbnail    VARCHAR(500),
  created_at   TIMESTAMPTZ DEFAULT now()
);

CREATE TABLE voice_rooms (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  channel_id       UUID NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  name             VARCHAR(80) NOT NULL,
  livekit_room     VARCHAR(120) UNIQUE,
  is_active        BOOLEAN DEFAULT true,
  max_participants INT DEFAULT 50,
  created_by       UUID NOT NULL,
  created_at       TIMESTAMPTZ DEFAULT now(),
  ended_at         TIMESTAMPTZ
);

CREATE TABLE voice_participants (
  id        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  room_id   UUID NOT NULL REFERENCES voice_rooms(id) ON DELETE CASCADE,
  user_id   UUID NOT NULL,
  joined_at TIMESTAMPTZ DEFAULT now(),
  left_at   TIMESTAMPTZ,
  is_muted  BOOLEAN DEFAULT false,
  is_video  BOOLEAN DEFAULT false
);

-- Indexes
CREATE INDEX idx_messages_channel  ON messages(channel_id, created_at DESC);
CREATE INDEX idx_messages_parent   ON messages(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX idx_messages_search   ON messages USING GIN(to_tsvector('english', content));
CREATE INDEX idx_messages_mentions ON messages USING GIN(mentions);
CREATE INDEX idx_ch_members_user   ON channel_members(user_id);
```

---

## 12. Implementation Summary

| Component | What to Build / Add |
|---|---|
| New microservice | `comm-svc` (port 3012) — channel, message, and voice management |
| New database | `rwptms_comm` (PostgreSQL port 5443) — 6 tables |
| New Docker container | `livekit/livekit-server` — voice/video WebRTC server |
| Gateway changes | 3 new controllers: `channel`, `message`, `voice` (Task 04) |
| `ws-gateway` changes | 10 new event types + channel room management (Task 05) |
| Web portal | `CommunicationPanel.tsx` — Discord-like sidebar + messages + voice HUD (Task 06) |
| NATS patterns | 15 new patterns (`comm.channel.*`, `comm.message.*`, `comm.voice.*`) |
| Auto-channel creation | Listeners for `team.created`, `team.member_added`, `user.registered` |
| NPM packages (backend) | `@livekit/livekit-server-sdk` |
| NPM packages (frontend) | `@livekit/components-react`, `@livekit/client` |

**Cost breakdown:**

| Technology | Cost |
|---|---|
| Livekit (self-hosted) | $0 — Apache 2.0 license |
| Socket.io (text chat) | $0 — already in stack |
| PostgreSQL (message storage) | $0 — already in stack |
| MinIO (file attachments) | $0 — already in stack |
| Additional server RAM (Livekit) | ~512 MB for small orgs |

No per-seat fees. No per-minute billing. No third-party SaaS lock-in.

---

*RWPTMS Communication System Specification v1.0 — Confidential — Internal Engineering Document*
