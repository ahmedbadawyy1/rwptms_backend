# RWPTMS Auto-Channel System — Complete Cursor Task Prompts
## Backend First (Tasks 01–08) → ws-gateway (Task 09) → Frontend (Tasks 10–12)

> **How to use:** Open Cursor → press CMD+L (or CTRL+L on Windows) → paste the full task block.
> Complete each task fully and verify it works before moving to the next.
> Backend tasks (01–08) must ALL be done before starting frontend (10–12).

---

## TASK 01 — Database: Create comm-svc + rwptms_comm Schema + All Entities

```
You are working in the RWPTMS NestJS monorepo.

Create the comm-svc microservice and its complete database.

STEP 1 — Scaffold the service:
  nest generate app comm-svc
  Port: 3012
  Transport: NATS (same as all other services)
  Database: new PostgreSQL database called rwptms_comm on port 5443

STEP 2 — Add to docker-compose.yml a new postgres container:
  comm-postgres:
    image: postgres:15
    environment:
      POSTGRES_DB: rwptms_comm
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
    ports:
      - "5443:5432"
    volumes:
      - comm_postgres_data:/var/lib/postgresql/data
    networks:
      - rwptms_network

STEP 3 — Create ALL TypeORM entities in apps/comm-svc/src/entities/:

--- channel.entity.ts ---
@Entity('channels')
export class Channel {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'team_id', nullable: true }) teamId: string | null;
  @Column({ length: 80 }) name: string;
  @Column({ length: 80 }) slug: string;
  @Column({ type: 'enum', enum: ['general','team','direct','custom'] }) type: string;
  @Column({ nullable: true }) description: string;
  @Column({ name: 'is_readonly', default: false }) isReadonly: boolean;
  @Column({ name: 'is_archived', default: false }) isArchived: boolean;
  @Column({ name: 'created_by' }) createdBy: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @UpdateDateColumn({ name: 'updated_at' }) updatedAt: Date;
  @Column({ name: 'ended_at', nullable: true }) endedAt: Date | null;
  // Relations:
  @OneToMany(() => ChannelMember, m => m.channel) members: ChannelMember[];
  @OneToMany(() => Message, m => m.channel) messages: Message[];
  @OneToMany(() => VoiceRoom, v => v.channel) voiceRooms: VoiceRoom[];
  // DB constraint: UNIQUE(organization_id, slug)
}

--- channel-member.entity.ts ---
@Entity('channel_members')
@Unique(['channelId', 'userId'])
export class ChannelMember {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'channel_id' }) channelId: string;
  @Column({ name: 'user_id' }) userId: string;
  @Column({ default: 'member' }) role: string; // 'owner' | 'manager' | 'member'
  @Column({ name: 'last_read_at', type: 'timestamptz', default: () => 'now()' }) lastReadAt: Date;
  @Column({ name: 'is_muted', default: false }) isMuted: boolean;
  @Column({ name: 'joined_at', type: 'timestamptz', default: () => 'now()' }) joinedAt: Date;
  @ManyToOne(() => Channel, c => c.members, { onDelete: 'CASCADE' }) channel: Channel;
}

--- message.entity.ts ---
@Entity('messages')
export class Message {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'channel_id' }) channelId: string;
  @Column({ name: 'organization_id' }) organizationId: string;
  @Column({ name: 'user_id', nullable: true }) userId: string | null; // null = system message
  @Column({ type: 'text', nullable: true }) content: string | null;
  @Column({ name: 'content_type', default: 'text' }) contentType: string; // 'text'|'system'|'file'
  @Column({ name: 'parent_id', nullable: true }) parentId: string | null;
  @Column({ name: 'is_edited', default: false }) isEdited: boolean;
  @Column({ name: 'is_deleted', default: false }) isDeleted: boolean;
  @Column({ type: 'jsonb', default: {} }) reactions: Record<string, string[]>;
  @Column({ type: 'uuid', array: true, default: [] }) mentions: string[];
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @Column({ name: 'edited_at', nullable: true }) editedAt: Date | null;
  @ManyToOne(() => Channel, c => c.messages, { onDelete: 'CASCADE' }) channel: Channel;
  @OneToMany(() => MessageAttachment, a => a.message) attachments: MessageAttachment[];
}

--- message-attachment.entity.ts ---
@Entity('message_attachments')
export class MessageAttachment {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'message_id' }) messageId: string;
  @Column({ name: 'file_name', length: 255 }) fileName: string;
  @Column({ name: 'file_size', type: 'bigint', nullable: true }) fileSize: number | null;
  @Column({ name: 'file_type', nullable: true }) fileType: string | null;
  @Column({ name: 'storage_path', nullable: true }) storagePath: string | null;
  @Column({ nullable: true }) thumbnail: string | null;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @ManyToOne(() => Message, m => m.attachments, { onDelete: 'CASCADE' }) message: Message;
}

--- voice-room.entity.ts ---
@Entity('voice_rooms')
export class VoiceRoom {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'channel_id' }) channelId: string;
  @Column({ length: 80 }) name: string;
  @Column({ name: 'livekit_room', length: 120, unique: true, nullable: true }) livekitRoom: string | null;
  @Column({ name: 'is_active', default: true }) isActive: boolean;
  @Column({ name: 'max_participants', default: 50 }) maxParticipants: number;
  @Column({ name: 'created_by' }) createdBy: string;
  @CreateDateColumn({ name: 'created_at' }) createdAt: Date;
  @Column({ name: 'ended_at', nullable: true }) endedAt: Date | null;
  @ManyToOne(() => Channel, c => c.voiceRooms, { onDelete: 'CASCADE' }) channel: Channel;
  @OneToMany(() => VoiceParticipant, p => p.room) participants: VoiceParticipant[];
}

--- voice-participant.entity.ts ---
@Entity('voice_participants')
export class VoiceParticipant {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column({ name: 'room_id' }) roomId: string;
  @Column({ name: 'user_id' }) userId: string;
  @Column({ name: 'joined_at', type: 'timestamptz', default: () => 'now()' }) joinedAt: Date;
  @Column({ name: 'left_at', nullable: true }) leftAt: Date | null;
  @Column({ name: 'is_muted', default: false }) isMuted: boolean;
  @Column({ name: 'is_video', default: false }) isVideo: boolean;
  @ManyToOne(() => VoiceRoom, r => r.participants, { onDelete: 'CASCADE' }) room: VoiceRoom;
}

STEP 4 — Create TypeORM migration file with ALL tables, indexes, and constraints:
  CREATE TYPE channel_type AS ENUM ('general','team','direct','custom');
  All 5 tables with exact column types as above.
  Indexes: idx_channels_org, idx_channels_team, idx_ch_members_user,
           idx_ch_members_ch, idx_msg_channel, idx_msg_parent,
           idx_msg_mentions (GIN on mentions UUID[]),
           idx_msg_search (GIN on to_tsvector('english', content) WHERE is_deleted=false),
           idx_voice_active, idx_participants
  Constraints: UNIQUE(organization_id, slug) on channels,
               UNIQUE(channel_id, user_id) on channel_members

STEP 5 — comm.module.ts:
  TypeOrmModule.forRoot({ database: 'rwptms_comm', port: 5443, entities: [all 5], synchronize: false })
  TypeOrmModule.forFeature([Channel, ChannelMember, Message, MessageAttachment, VoiceRoom, VoiceParticipant])
  ClientsModule.register([{ name: 'NATS_SERVICE', transport: Transport.NATS }])

STEP 6 — Add to .env.example:
  COMM_DB_HOST=localhost
  COMM_DB_PORT=5443
  COMM_DB_NAME=rwptms_comm
  COMM_DB_USER=postgres
  COMM_DB_PASS=postgres
  SYSTEM_USER_UUID=00000000-0000-0000-0000-000000000000
```

---

## TASK 02 — Channel Service: Full CRUD + Unread Counts + DM Creation

```
In apps/comm-svc/src/services/channel.service.ts, build the complete channel service.

Inject: Repository<Channel>, Repository<ChannelMember>, Repository<Message>,
        ClientProxy (NATS), ConfigService

IMPLEMENT THESE METHODS EXACTLY:

--- create(dto: CreateChannelDto): Promise<Channel> ---
  dto shape: { orgId, teamId?, name, type, isReadonly?, createdBy }
  1. Generate slug:
     - type='team': slug = 'team-' + slugify(name)   (slugify: lowercase, spaces→hyphens, remove non-alphanumeric)
     - type='general': slug = 'general'
     - type='direct': slug passed in directly (pre-computed)
     - type='custom': slug = slugify(name)
  2. Check UNIQUE(orgId, slug) — if collision append '-2', '-3' etc until unique
  3. INSERT into channels
  4. After save: emit NATS 'comm.channel.created' { channel, orgId }
  5. Return saved channel

--- listForUser(userId: string, orgId: string): Promise<ChannelWithUnreadCount[]> ---
  SELECT c.*, cm.last_read_at, cm.is_muted, cm.role,
    (SELECT COUNT(*) FROM messages m
     WHERE m.channel_id = c.id
     AND m.created_at > cm.last_read_at
     AND m.is_deleted = false) as unread_count
  FROM channels c
  JOIN channel_members cm ON cm.channel_id = c.id
  WHERE cm.user_id = :userId
  AND c.organization_id = :orgId
  AND c.is_archived = false
  ORDER BY:
    1. unread_count DESC
    2. type order: direct first, then general, then team, then custom
    3. name ASC within same type

--- getById(channelId: string, userId: string): Promise<Channel> ---
  Find channel by ID. Verify userId is in channel_members. Throw ForbiddenException if not.
  Load relations: members (with user details via NATS call to user-svc), voiceRooms (is_active only)

--- addMember(channelId: string, userId: string, role = 'member'): Promise<void> ---
  INSERT INTO channel_members (channel_id, user_id, role, last_read_at, joined_at)
  VALUES (:channelId, :userId, :role, now(), now())
  ON CONFLICT (channel_id, user_id) DO NOTHING     ← CRITICAL: idempotent
  After insert: emit NATS 'comm.member.added' { channelId, userId, role, orgId }

--- removeMember(channelId: string, userId: string): Promise<void> ---
  DELETE FROM channel_members WHERE channel_id = :channelId AND user_id = :userId
  After delete: emit NATS 'comm.member.removed' { channelId, userId }

--- markRead(channelId: string, userId: string): Promise<void> ---
  UPDATE channel_members SET last_read_at = now()
  WHERE channel_id = :channelId AND user_id = :userId

--- muteToggle(channelId: string, userId: string): Promise<boolean> ---
  Flip is_muted for this (channelId, userId) pair. Return new value.

--- archive(channelId: string): Promise<void> ---
  UPDATE channels SET is_archived = true, ended_at = now() WHERE id = :channelId
  DELETE FROM channel_members WHERE channel_id = :channelId
  Emit NATS 'comm.channel.archived' { channelId, orgId }

--- getOrCreateDM(userId1: string, userId2: string, orgId: string): Promise<Channel> ---
  Deterministic slug: 'dm-' + [userId1, userId2].sort().join('-').slice(0, 50)
  Try: SELECT * FROM channels WHERE slug = :dmSlug AND organization_id = :orgId
  If found: return it
  If not found:
    channel = create({ orgId, slug: dmSlug, name: dmSlug, type: 'direct', createdBy: userId1 })
    addMember(channel.id, userId1)
    addMember(channel.id, userId2)
  Return channel

--- rename(channelId: string, newName: string, orgId: string): Promise<void> ---
  newSlug = 'team-' + slugify(newName)  (only team channels can be renamed this way)
  UPDATE channels SET name = newSlug, slug = newSlug, updated_at = now() WHERE id = :channelId
  Emit NATS 'comm.channel.renamed' { channelId, newName: newSlug, orgId }

Also create: CreateChannelDto with class-validator decorators.
```

---

## TASK 03 — Message Service: Send + List + Edit + Delete + React + Search + System

```
In apps/comm-svc/src/services/message.service.ts, build the complete message service.

Inject: Repository<Message>, Repository<MessageAttachment>, Repository<ChannelMember>,
        ChannelService, ClientProxy (NATS), ConfigService

CONSTANT at top of file:
  const SYSTEM_USER_UUID = '00000000-0000-0000-0000-000000000000';

IMPLEMENT THESE METHODS EXACTLY:

--- send(dto: SendMessageDto, userId: string, orgId: string): Promise<Message> ---
  dto shape: { channelId, content?, attachmentIds? }

  1. VALIDATE:
     - User is a channel member: SELECT 1 FROM channel_members WHERE channel_id=:cId AND user_id=:uId
     - If channel.isReadonly = true: user role must be 'manager' or 'owner' (check channel_members.role)
     - content or attachmentIds must be provided (cannot send empty message)

  2. PARSE @MENTIONS from content string:
     - Regex: /@([a-zA-Z0-9_\u0600-\u06FF]+)/g  (supports Arabic names)
     - For each match: call user-svc via NATS 'user.find_by_name' { name: match, orgId }
     - Collect found userIds into mentions: string[]

  3. INSERT message:
     { channelId, organizationId: orgId, userId, content, contentType: 'text',
       mentions, reactions: {}, isEdited: false, isDeleted: false }

  4. AFTER SAVE (in parallel, don't await all):
     a. Emit NATS 'comm.message.sent' { message (full), channelId, orgId }
        → ws-gateway will broadcast 'message:new' to channel room
     b. For each userId in mentions:
        Emit NATS 'comm.mention.new' { mentionedUserId: uid, message, channelId, senderUserId: userId }
        → ws-gateway will emit 'mention:new' to user:{uid} room
     c. Emit NATS 'comm.notification.needed' { type: 'message', channelId, senderId: userId, orgId }
        → notif-svc will decide who gets FCM push based on who is online

  5. RETURN saved message (with attachments loaded)

--- sendSystem(channelId: string, text: string): Promise<Message> ---
  INSERT message with userId = SYSTEM_USER_UUID, contentType = 'system', content = text
  Emit NATS 'comm.message.sent' same as above
  System messages shown gray+italic in UI with no avatar

--- list(channelId: string, cursor?: string, limit = 50): Promise<Message[]> ---
  Base query:
    SELECT m.*, json_agg(a.*) as attachments
    FROM messages m
    LEFT JOIN message_attachments a ON a.message_id = m.id
    WHERE m.channel_id = :channelId
    AND m.is_deleted = false
    AND (:cursor IS NULL OR m.created_at < :cursor::timestamptz)
    GROUP BY m.id
    ORDER BY m.created_at DESC
    LIMIT :limit
  Return array (client reverses to show oldest at top)

--- listReplies(parentId: string): Promise<Message[]> ---
  SELECT * FROM messages WHERE parent_id = :parentId AND is_deleted = false
  ORDER BY created_at ASC

--- edit(messageId: string, userId: string, content: string, userRole: string): Promise<Message> ---
  Load message. If message.userId !== userId: throw ForbiddenException.
  If userRole === 'employee': check edited within 24h (createdAt + 24h > now())
  UPDATE: content = :content, is_edited = true, edited_at = now()
  Emit NATS 'comm.message.edited' { messageId, channelId, content, editedAt }

--- softDelete(messageId: string, userId: string, userRole: string): Promise<void> ---
  Load message.
  Allowed if: message.userId === userId  OR  userRole IN ['manager','org_admin','super_admin']
  UPDATE: is_deleted = true, content = null (wipe content on delete)
  Emit NATS 'comm.message.deleted' { messageId, channelId }

--- react(messageId: string, userId: string, emoji: string): Promise<Record<string,string[]>> ---
  Load message.reactions (JSONB).
  Toggle logic:
    if reactions[emoji] includes userId → remove userId from array
    if reactions[emoji] does NOT include userId → add userId to array
    if reactions[emoji] becomes empty → delete the key entirely
  UPDATE messages SET reactions = :newReactions WHERE id = :messageId
  Emit NATS 'comm.message.reaction' { messageId, channelId, emoji, reactions: newReactions, reactorId: userId }
  Return newReactions

--- pin(messageId: string, channelId: string): Promise<void> ---
  We store pinned in a separate table — create message_pins table:
    id UUID PK, channel_id UUID FK, message_id UUID FK, pinned_by UUID, pinned_at TIMESTAMPTZ
    UNIQUE(channel_id, message_id)
  INSERT INTO message_pins (enforce max 10 pinned per channel — delete oldest if at limit)
  Emit NATS 'comm.message.pinned' { messageId, channelId }

--- getPinned(channelId: string): Promise<Message[]> ---
  SELECT m.* FROM messages m
  JOIN message_pins p ON p.message_id = m.id
  WHERE p.channel_id = :channelId AND m.is_deleted = false
  ORDER BY p.pinned_at DESC LIMIT 10

--- search(query: string, orgId: string, userId: string, channelId?: string): Promise<Message[]> ---
  Get user's accessible channel IDs:
    SELECT channel_id FROM channel_members WHERE user_id = :userId

  Search query:
    SELECT m.*, c.name as channel_name
    FROM messages m
    JOIN channels c ON c.id = m.channel_id
    WHERE m.organization_id = :orgId
    AND m.is_deleted = false
    AND m.channel_id = ANY(:userChannelIds)
    AND (:channelId IS NULL OR m.channel_id = :channelId)
    AND to_tsvector('english', m.content) @@ plainto_tsquery('english', :query)
    ORDER BY m.created_at DESC
    LIMIT 50
```

---

## TASK 04 — Voice Service: Livekit Rooms + Token Generation + Webhook

```
In apps/comm-svc/src/services/voice.service.ts, build the complete voice service.

INSTALL FIRST (run in apps/comm-svc/):
  pnpm add @livekit/livekit-server-sdk

Inject: Repository<VoiceRoom>, Repository<VoiceParticipant>, Repository<Channel>,
        ClientProxy (NATS), ConfigService, SchedulerRegistry (for auto-end timer)

--- createRoom(channelId: string, name: string, createdBy: string, orgId: string): Promise<VoiceRoom> ---
  1. Generate unique Livekit room name:
     livekitRoom = `rwptms-${orgId}-${uuidv4()}`
  2. INSERT voice_rooms:
     { channelId, name, livekitRoom, isActive: true, maxParticipants: 50, createdBy }
  3. Emit NATS 'comm.voice.room_created':
     { roomId: room.id, livekitRoom, channelId, orgId, createdBy, name }
  4. Return saved VoiceRoom

--- joinRoom(roomId: string, userId: string, userName: string, userRole: string): Promise<{livekitToken: string, livekitWsUrl: string}> ---
  1. Load room: SELECT * FROM voice_rooms WHERE id = :roomId AND is_active = true
     If null: throw RpcException('ROOM_NOT_FOUND_OR_ENDED')

  2. Check capacity:
     activeCount = SELECT COUNT(*) FROM voice_participants
       WHERE room_id = :roomId AND left_at IS NULL
     If activeCount >= room.maxParticipants: throw RpcException('ROOM_FULL')

  3. Generate Livekit AccessToken (EXACT CODE — DO NOT CHANGE):
     import { AccessToken } from '@livekit/livekit-server-sdk';
     const at = new AccessToken(
       this.configService.get('LIVEKIT_API_KEY'),
       this.configService.get('LIVEKIT_API_SECRET'),
       { identity: userId, name: userName, ttl: '4h' }
     );
     at.addGrant({
       room:            room.livekitRoom,
       roomJoin:        true,
       canPublish:      true,
       canSubscribe:    true,
       canPublishData:  ['manager','org_admin','super_admin'].includes(userRole),
     });
     const token = await at.toJwt();

  4. Upsert voice_participants:
     INSERT INTO voice_participants (room_id, user_id, joined_at)
     VALUES (:roomId, :userId, now())
     ON CONFLICT (room_id, user_id)
     DO UPDATE SET joined_at = now(), left_at = NULL, is_muted = false

  5. Emit NATS 'comm.voice.user_joined':
     { roomId, userId, userName, channelId: room.channelId, orgId }

  6. Return:
     { livekitToken: token, livekitWsUrl: this.configService.get('LIVEKIT_WS_URL') }

--- leaveRoom(roomId: string, userId: string): Promise<void> ---
  1. UPDATE voice_participants SET left_at = now()
     WHERE room_id = :roomId AND user_id = :userId AND left_at IS NULL

  2. Load room to get channelId
  3. Emit NATS 'comm.voice.user_left' { roomId, userId, channelId }

  4. Check if 0 active participants remain:
     count = SELECT COUNT(*) FROM voice_participants WHERE room_id=:roomId AND left_at IS NULL
     If count === 0:
       Schedule auto-end after 30 seconds using setTimeout:
         setTimeout(async () => {
           const stillEmpty = SELECT COUNT(*) ... (recheck)
           if (stillEmpty === 0) this.endRoom(roomId, 'system', 'system')
         }, 30000)

--- endRoom(roomId: string, requesterId: string, requesterRole: string): Promise<void> ---
  1. Load room. Assert: requesterRole === 'manager' OR room.createdBy === requesterId OR requesterId === 'system'
  2. Close all participants: UPDATE voice_participants SET left_at = now() WHERE room_id = :roomId AND left_at IS NULL
  3. Update room: UPDATE voice_rooms SET is_active = false, ended_at = now() WHERE id = :roomId
  4. Call Livekit API to delete the room (so it's removed from Livekit server too):
     import { RoomServiceClient } from '@livekit/livekit-server-sdk';
     const roomService = new RoomServiceClient(
       this.configService.get('LIVEKIT_HTTP_URL'),
       this.configService.get('LIVEKIT_API_KEY'),
       this.configService.get('LIVEKIT_API_SECRET'),
     );
     await roomService.deleteRoom(room.livekitRoom).catch(() => {});  // ignore if already gone
  5. Emit NATS 'comm.voice.room_ended' { roomId, channelId: room.channelId, orgId }

--- muteParticipant(roomId: string, targetUserId: string, requesterId: string): Promise<void> ---
  UPDATE voice_participants SET is_muted = true WHERE room_id=:roomId AND user_id=:targetUserId
  Get room channelId.
  Emit NATS 'comm.voice.user_muted' { roomId, userId: targetUserId, channelId, mutedBy: requesterId }

--- handleLivekitWebhook(body: string, authHeader: string): Promise<void> ---
  VALIDATE webhook signature (REQUIRED — reject invalid webhooks):
    import { WebhookReceiver } from '@livekit/livekit-server-sdk';
    const receiver = new WebhookReceiver(
      this.configService.get('LIVEKIT_API_KEY'),
      this.configService.get('LIVEKIT_API_SECRET'),
    );
    const event = await receiver.receive(body, authHeader);  // throws if invalid

  Handle event types:
    'participant_left':
      UPDATE voice_participants SET left_at = now()
      WHERE room_id = (SELECT id FROM voice_rooms WHERE livekit_room = event.room.name)
      AND user_id = event.participant.identity

    'room_finished':
      UPDATE voice_rooms SET is_active = false, ended_at = now()
      WHERE livekit_room = event.room.name
      Emit 'comm.voice.room_ended' NATS event

--- getActiveRooms(channelId: string): Promise<VoiceRoom[]> ---
  SELECT vr.*, json_agg(vp.*) as participants
  FROM voice_rooms vr
  LEFT JOIN voice_participants vp ON vp.room_id = vr.id AND vp.left_at IS NULL
  WHERE vr.channel_id = :channelId AND vr.is_active = true
  GROUP BY vr.id

Add env vars to .env.example:
  LIVEKIT_API_KEY=rwptms-livekit-key
  LIVEKIT_API_SECRET=         (generate: openssl rand -hex 32)
  LIVEKIT_WS_URL=wss://your-domain.com:7881
  LIVEKIT_HTTP_URL=http://livekit:7880
```

---

## TASK 05 — NATS Event Listeners: ALL 8 Auto-Channel Creation Handlers

```
In apps/comm-svc/src/comm.controller.ts, implement ALL 8 auto-creation event handlers.

These are @EventPattern handlers (fire-and-forget from other services).
They MUST be idempotent — running twice must produce the same result as running once.

Inject: ChannelService, MessageService, ClientProxy (for notif-svc push calls)

HELPER FUNCTION (put at top of file or in a utils file):
  function slugify(text: string): string {
    return text
      .toLowerCase()
      .trim()
      .replace(/[\s_]+/g, '-')      // spaces and underscores → hyphens
      .replace(/[^\w\u0600-\u06FF-]/g, '') // remove non-word chars (keep Arabic)
      .replace(/--+/g, '-')          // collapse multiple hyphens
      .replace(/^-|-$/g, '');        // trim leading/trailing hyphens
  }
  // 'Backend Team' → 'backend-team'
  // 'فريق التقنية' → 'فريق-التقنية'

--- @EventPattern('org.registered') ---
  async onOrgRegistered(event: { orgId: string; adminUserId: string; memberIds: string[] }) {
    // Create #general
    const general = await this.channelSvc.create({
      orgId: event.orgId,
      name: 'general',
      slug: 'general',
      type: 'general',
      isReadonly: false,
      createdBy: event.adminUserId,
    });

    // Create #announcements (read-only for employees)
    const announce = await this.channelSvc.create({
      orgId: event.orgId,
      name: 'announcements',
      slug: 'announcements',
      type: 'general',
      isReadonly: true,
      createdBy: event.adminUserId,
    });

    // Add ALL current members to #general
    for (const uid of event.memberIds) {
      await this.channelSvc.addMember(general.id, uid, 'member');
    }

    // Add admin to #announcements as writer
    await this.channelSvc.addMember(announce.id, event.adminUserId, 'owner');

    // System welcome message
    await this.msgSvc.sendSystem(general.id, 'Welcome to your organization! This is your #general channel — everyone is here.');
  }

--- @EventPattern('team.created') ---
  async onTeamCreated(event: {
    teamId: string; teamName: string; orgId: string;
    memberIds: string[]; managerIds: string[];
  }) {
    const slug = 'team-' + slugify(event.teamName);

    // Create team channel
    const channel = await this.channelSvc.create({
      orgId: event.orgId,
      teamId: event.teamId,
      name: slug,
      slug: slug,
      type: 'team',
      isReadonly: false,
      createdBy: 'system',
    });

    // Add all team members
    for (const uid of event.memberIds) {
      await this.channelSvc.addMember(channel.id, uid, 'member');
    }

    // Add all managers (they can see all team channels)
    for (const mid of event.managerIds) {
      await this.channelSvc.addMember(channel.id, mid, 'manager');
    }

    // Welcome system message
    await this.msgSvc.sendSystem(
      channel.id,
      `Welcome to #${slug}! This channel was created automatically for the ${event.teamName} team.`
    );
  }

--- @EventPattern('team.member_added') ---
  async onTeamMemberAdded(event: { teamId: string; userId: string; orgId: string; userName: string }) {
    // Find the team's channel
    const channel = await this.channelRepo.findOne({
      where: { teamId: event.teamId, isArchived: false }
    });
    if (!channel) return; // team channel not created yet — skip

    // Add member (idempotent — ON CONFLICT DO NOTHING in addMember)
    await this.channelSvc.addMember(channel.id, event.userId, 'member');

    // System message in channel
    await this.msgSvc.sendSystem(channel.id, `@${event.userName} joined the team.`);

    // Push notification to the new member
    this.natsClient.emit('notification.push', {
      userId: event.userId,
      title: `You joined #${channel.name}`,
      body: `You have been added to the ${channel.name} channel`,
      type: 'channel_joined',
      data: { channelId: channel.id },
    });
  }

--- @EventPattern('team.member_removed') ---
  async onTeamMemberRemoved(event: { teamId: string; userId: string; userName: string }) {
    const channel = await this.channelRepo.findOne({
      where: { teamId: event.teamId, isArchived: false }
    });
    if (!channel) return;

    await this.channelSvc.removeMember(channel.id, event.userId);
    await this.msgSvc.sendSystem(channel.id, `@${event.userName} left the team.`);
    // Note: message history is preserved — only membership is removed
  }

--- @EventPattern('team.renamed') ---
  async onTeamRenamed(event: {
    teamId: string; oldName: string; newName: string; orgId: string;
  }) {
    const channel = await this.channelRepo.findOne({
      where: { teamId: event.teamId, isArchived: false }
    });
    if (!channel) return;

    const oldSlug = channel.slug;
    const newSlug = 'team-' + slugify(event.newName);

    await this.channelRepo.update(channel.id, {
      name: newSlug,
      slug: newSlug,
      updatedAt: new Date(),
    });

    await this.msgSvc.sendSystem(channel.id, `Channel renamed from #${oldSlug} to #${newSlug}.`);

    // Tell all connected clients to update their sidebar
    this.natsClient.emit('comm.channel.renamed', {
      channelId: channel.id,
      oldSlug,
      newSlug,
      orgId: event.orgId,
    });
  }

--- @EventPattern('team.deleted') ---
  async onTeamDeleted(event: { teamId: string; orgId: string }) {
    const channel = await this.channelRepo.findOne({
      where: { teamId: event.teamId }
    });
    if (!channel) return;

    // Archive (soft delete) — do NOT hard delete
    await this.channelSvc.archive(channel.id);
    // archive() already: sets is_archived=true, removes all members, emits NATS event
  }

--- @EventPattern('user.registered') ---
  async onUserRegistered(event: { userId: string; orgId: string; fullName: string }) {
    // Find this org's #general channel
    const general = await this.channelRepo.findOne({
      where: { organizationId: event.orgId, type: 'general', name: 'general' }
    });
    if (!general) return; // org channels not created yet (race condition) — safe to skip

    await this.channelSvc.addMember(general.id, event.userId, 'member');
    await this.msgSvc.sendSystem(general.id, `Welcome @${event.fullName} to the team! 👋`);
  }

--- @EventPattern('user.deactivated') ---
  async onUserDeactivated(event: { userId: string; orgId: string }) {
    // Find ALL channels this user is a member of
    const memberships = await this.memberRepo.find({
      where: { userId: event.userId }
    });

    // Remove from all channels
    if (memberships.length > 0) {
      await this.memberRepo.delete({ userId: event.userId });

      // Notify each channel that this member left
      for (const m of memberships) {
        this.natsClient.emit('comm.member.removed', {
          channelId: m.channelId,
          userId: event.userId,
        });
      }
    }
  }
```

---

## TASK 06 — NATS Message Patterns: comm.controller.ts Handlers

```
In apps/comm-svc/src/comm.controller.ts, add ALL @MessagePattern handlers.
These are request-response (called via NATS send from gateway), unlike the
@EventPattern handlers above which are fire-and-forget.

@MessagePattern('comm.channel.list')
  async listChannels(data: { userId: string; orgId: string }) {
    return this.channelSvc.listForUser(data.userId, data.orgId);
  }

@MessagePattern('comm.channel.get')
  async getChannel(data: { channelId: string; userId: string }) {
    return this.channelSvc.getById(data.channelId, data.userId);
  }

@MessagePattern('comm.channel.create')
  async createChannel(data: CreateChannelDto & { userId: string; orgId: string; userRole: string }) {
    // Only managers can create custom channels
    if (!['manager','org_admin','super_admin'].includes(data.userRole)) {
      throw new RpcException('FORBIDDEN: only managers can create channels');
    }
    return this.channelSvc.create({ ...data, createdBy: data.userId });
  }

@MessagePattern('comm.channel.add_member')
  async addMember(data: { channelId: string; targetUserId: string; requesterId: string; role?: string }) {
    return this.channelSvc.addMember(data.channelId, data.targetUserId, data.role ?? 'member');
  }

@MessagePattern('comm.channel.remove_member')
  async removeMember(data: { channelId: string; targetUserId: string; requesterId: string }) {
    return this.channelSvc.removeMember(data.channelId, data.targetUserId);
  }

@MessagePattern('comm.channel.mark_read')
  async markRead(data: { channelId: string; userId: string }) {
    return this.channelSvc.markRead(data.channelId, data.userId);
  }

@MessagePattern('comm.channel.mute_toggle')
  async muteToggle(data: { channelId: string; userId: string }) {
    return this.channelSvc.muteToggle(data.channelId, data.userId);
  }

@MessagePattern('comm.channel.archive')
  async archiveChannel(data: { channelId: string; requesterId: string; userRole: string }) {
    if (!['org_admin','super_admin'].includes(data.userRole)) {
      throw new RpcException('FORBIDDEN: only admins can archive channels');
    }
    return this.channelSvc.archive(data.channelId);
  }

@MessagePattern('comm.message.send')
  async sendMessage(data: SendMessageDto & { userId: string; orgId: string }) {
    return this.msgSvc.send(data, data.userId, data.orgId);
  }

@MessagePattern('comm.message.list')
  async listMessages(data: { channelId: string; cursor?: string; limit?: number; userId: string }) {
    // Verify membership first
    await this.channelSvc.getById(data.channelId, data.userId);
    return this.msgSvc.list(data.channelId, data.cursor, data.limit ?? 50);
  }

@MessagePattern('comm.message.edit')
  async editMessage(data: { messageId: string; content: string; userId: string; userRole: string }) {
    return this.msgSvc.edit(data.messageId, data.userId, data.content, data.userRole);
  }

@MessagePattern('comm.message.delete')
  async deleteMessage(data: { messageId: string; userId: string; userRole: string }) {
    return this.msgSvc.softDelete(data.messageId, data.userId, data.userRole);
  }

@MessagePattern('comm.message.react')
  async reactToMessage(data: { messageId: string; userId: string; emoji: string }) {
    return this.msgSvc.react(data.messageId, data.userId, data.emoji);
  }

@MessagePattern('comm.message.pin')
  async pinMessage(data: { messageId: string; channelId: string; userId: string; userRole: string }) {
    if (!['manager','org_admin','super_admin'].includes(data.userRole)) {
      throw new RpcException('FORBIDDEN: only managers can pin messages');
    }
    return this.msgSvc.pin(data.messageId, data.channelId);
  }

@MessagePattern('comm.message.pinned')
  async getPinnedMessages(data: { channelId: string; userId: string }) {
    await this.channelSvc.getById(data.channelId, data.userId);  // verify membership
    return this.msgSvc.getPinned(data.channelId);
  }

@MessagePattern('comm.message.search')
  async searchMessages(data: { query: string; orgId: string; userId: string; channelId?: string }) {
    return this.msgSvc.search(data.query, data.orgId, data.userId, data.channelId);
  }

@MessagePattern('comm.voice.create_room')
  async createVoiceRoom(data: { channelId: string; name: string; userId: string; orgId: string }) {
    return this.voiceSvc.createRoom(data.channelId, data.name, data.userId, data.orgId);
  }

@MessagePattern('comm.voice.join')
  async joinVoiceRoom(data: { roomId: string; userId: string; userName: string; userRole: string }) {
    return this.voiceSvc.joinRoom(data.roomId, data.userId, data.userName, data.userRole);
  }

@MessagePattern('comm.voice.leave')
  async leaveVoiceRoom(data: { roomId: string; userId: string }) {
    return this.voiceSvc.leaveRoom(data.roomId, data.userId);
  }

@MessagePattern('comm.voice.end_room')
  async endVoiceRoom(data: { roomId: string; userId: string; userRole: string }) {
    return this.voiceSvc.endRoom(data.roomId, data.userId, data.userRole);
  }

@MessagePattern('comm.voice.get_active_rooms')
  async getActiveRooms(data: { channelId: string; userId: string }) {
    return this.voiceSvc.getActiveRooms(data.channelId);
  }

@MessagePattern('comm.voice.mute_participant')
  async muteParticipant(data: { roomId: string; targetUserId: string; requesterId: string; userRole: string }) {
    if (!['manager','org_admin','super_admin'].includes(data.userRole)) {
      throw new RpcException('FORBIDDEN');
    }
    return this.voiceSvc.muteParticipant(data.roomId, data.targetUserId, data.requesterId);
  }

// Livekit webhook endpoint — add to a separate CommHttpController (not NATS):
@Controller('/livekit')
export class LivekitWebhookController {
  @Post('webhook')
  async handleWebhook(
    @Headers('Authorization') authHeader: string,
    @Body() body: string,
    @RawBody() rawBody: Buffer,
  ) {
    await this.voiceSvc.handleLivekitWebhook(rawBody.toString(), authHeader);
    return { received: true };
  }
}
// NOTE: This needs @nestjs/platform-express rawBody enabled in main.ts:
//   app = await NestFactory.create(AppModule, { rawBody: true });
```

---

## TASK 07 — API Gateway: Communication Controllers (HTTP Routes)

```
In apps/gateway/src/controllers/, create 3 new controller files.
All use @UseGuards(JwtAuthGuard, RolesGuard).
All extract userId, orgId, userRole from the JWT via @CurrentUser() decorator.
All forward to comm-svc via this.commClient.send(COMM_PATTERN.XXX, payload).

Add COMM_SERVICE to ClientsModule in gateway.module.ts:
  { name: 'COMM_SERVICE', transport: Transport.NATS }

Add all patterns to libs/shared/src/constants/nats-patterns.ts:
  export const COMM_PATTERNS = {
    CHANNEL_LIST: 'comm.channel.list',
    CHANNEL_GET: 'comm.channel.get',
    CHANNEL_CREATE: 'comm.channel.create',
    CHANNEL_ADD_MEMBER: 'comm.channel.add_member',
    CHANNEL_REMOVE_MEMBER: 'comm.channel.remove_member',
    CHANNEL_MARK_READ: 'comm.channel.mark_read',
    CHANNEL_MUTE: 'comm.channel.mute_toggle',
    CHANNEL_ARCHIVE: 'comm.channel.archive',
    MESSAGE_SEND: 'comm.message.send',
    MESSAGE_LIST: 'comm.message.list',
    MESSAGE_EDIT: 'comm.message.edit',
    MESSAGE_DELETE: 'comm.message.delete',
    MESSAGE_REACT: 'comm.message.react',
    MESSAGE_PIN: 'comm.message.pin',
    MESSAGE_PINNED: 'comm.message.pinned',
    MESSAGE_SEARCH: 'comm.message.search',
    VOICE_CREATE: 'comm.voice.create_room',
    VOICE_JOIN: 'comm.voice.join',
    VOICE_LEAVE: 'comm.voice.leave',
    VOICE_END: 'comm.voice.end_room',
    VOICE_ACTIVE: 'comm.voice.get_active_rooms',
    VOICE_MUTE: 'comm.voice.mute_participant',
  };

--- channel.controller.ts ---
  @Get('/channels')                  → CHANNEL_LIST  { userId, orgId }
  @Post('/channels')                 → CHANNEL_CREATE { ...body, userId, orgId, userRole }
  @Get('/channels/:id')              → CHANNEL_GET { channelId: params.id, userId }
  @Post('/channels/:id/members')     → CHANNEL_ADD_MEMBER { channelId, targetUserId: body.userId, requesterId: userId }
  @Delete('/channels/:id/members/:userId') → CHANNEL_REMOVE_MEMBER { channelId, targetUserId: params.userId, requesterId: userId }
  @Post('/channels/:id/read')        → CHANNEL_MARK_READ { channelId: params.id, userId }
  @Put('/channels/:id/mute')         → CHANNEL_MUTE { channelId: params.id, userId }
  @Delete('/channels/:id')           → CHANNEL_ARCHIVE { channelId: params.id, requesterId: userId, userRole }

--- message.controller.ts ---
  @Get('/channels/:id/messages')          → MESSAGE_LIST { channelId, cursor: query.cursor, limit: query.limit, userId }
  @Post('/channels/:id/messages')         → MESSAGE_SEND { channelId, content: body.content, userId, orgId }
  @Post('/channels/:id/messages/upload')  → Handle file upload → save to MinIO → call MESSAGE_SEND with attachment
  @Put('/messages/:id')                   → MESSAGE_EDIT { messageId: params.id, content: body.content, userId, userRole }
  @Delete('/messages/:id')                → MESSAGE_DELETE { messageId: params.id, userId, userRole }
  @Post('/messages/:id/reactions')        → MESSAGE_REACT { messageId: params.id, emoji: body.emoji, userId }
  @Post('/messages/:id/pin')              → MESSAGE_PIN { messageId: params.id, channelId: body.channelId, userId, userRole }
  @Get('/channels/:id/pinned')            → MESSAGE_PINNED { channelId: params.id, userId }
  @Get('/messages/search')                → MESSAGE_SEARCH { query: query.q, orgId, userId, channelId: query.channelId }
  @Get('/messages/:id/replies')           → MESSAGE_REPLIES { messageId: params.id, userId }

--- voice.controller.ts ---
  @Post('/channels/:id/voice')            → VOICE_CREATE { channelId: params.id, name: body.name ?? 'Voice Room', userId, orgId }
  @Get('/channels/:id/voice')             → VOICE_ACTIVE { channelId: params.id, userId }
  @Post('/voice/:roomId/join')            → VOICE_JOIN { roomId: params.roomId, userId, userName: user.fullName, userRole }
  @Post('/voice/:roomId/leave')           → VOICE_LEAVE { roomId: params.roomId, userId }
  @Delete('/voice/:roomId')               → VOICE_END { roomId: params.roomId, userId, userRole }
  @Post('/voice/:roomId/mute/:targetId')  → VOICE_MUTE { roomId, targetUserId: params.targetId, requesterId: userId, userRole }

DTOs to create (with class-validator):
  CreateChannelDto: { name: string (required, min 1, max 80), description?: string }
  SendMessageDto: { content?: string, attachmentIds?: string[] } (at least one required)
  ReactMessageDto: { emoji: string (required, must be a valid emoji) }
  CreateVoiceRoomDto: { name?: string }
```

---

## TASK 08 — ws-gateway: Wire ALL Channel + Voice Real-Time Events

```
In apps/ws-gateway/src/events.controller.ts and apps/ws-gateway/src/gateway.ts,
add all communication real-time events.

ADD to GatewayService or wherever socket connection is handled:

--- ON SOCKET CONNECTION ---
  socket.on('connect', async () => {
    const { userId, orgId } = socket.data;  // set by JWT auth middleware

    // 1. Personal room for DMs and @mentions
    socket.join(`user:${userId}`);

    // 2. Org room for org-wide events
    socket.join(`org:${orgId}`);

    // 3. Auto-join ALL channels this user is a member of
    const channels = await firstValueFrom(
      this.commClient.send('comm.channel.list', { userId, orgId })
    );
    for (const ch of channels) {
      socket.join(`channel:${ch.id}`);
    }
  });

--- CLIENT EVENTS (socket.on) ---
  socket.on('typing:start', (data: { channelId: string }) => {
    socket.to(`channel:${data.channelId}`).emit('user:typing', {
      userId: socket.data.userId,
      name: socket.data.fullName,
      isTyping: true,
    });
  });

  socket.on('typing:stop', (data: { channelId: string }) => {
    socket.to(`channel:${data.channelId}`).emit('user:typing', {
      userId: socket.data.userId,
      name: socket.data.fullName,
      isTyping: false,
    });
  });

  socket.on('channel:join', (data: { channelId: string }) => {
    socket.join(`channel:${data.channelId}`);
  });

  socket.on('channel:leave', (data: { channelId: string }) => {
    socket.leave(`channel:${data.channelId}`);
  });

  socket.on('message:read', (data: { channelId: string }) => {
    this.commClient.emit('comm.channel.mark_read', {
      channelId: data.channelId,
      userId: socket.data.userId,
    });
  });

--- NATS EVENT BRIDGES (add @EventPattern handlers) ---
  @EventPattern('comm.message.sent')
    to: `channel:${event.channelId}`  emit: 'message:new'  payload: event.message

  @EventPattern('comm.message.edited')
    to: `channel:${event.channelId}`  emit: 'message:edited'  payload: { messageId, content, editedAt }

  @EventPattern('comm.message.deleted')
    to: `channel:${event.channelId}`  emit: 'message:deleted'  payload: { messageId }

  @EventPattern('comm.message.reaction')
    to: `channel:${event.channelId}`  emit: 'message:reaction'  payload: { messageId, emoji, reactions }

  @EventPattern('comm.mention.new')
    to: `user:${event.mentionedUserId}`  emit: 'mention:new'  payload: event

  @EventPattern('comm.channel.created')
    to: `org:${event.orgId}`  emit: 'channel:created'  payload: event.channel

  @EventPattern('comm.channel.renamed')
    to: `channel:${event.channelId}`  emit: 'channel:updated'  payload: { channelId, newSlug }
    ALSO: to: `org:${event.orgId}`  emit: 'channel:updated'  (same payload)

  @EventPattern('comm.channel.archived')
    to: `org:${event.orgId}`  emit: 'channel:archived'  payload: { channelId }

  @EventPattern('comm.member.added')
    to: `channel:${event.channelId}`  emit: 'member:added'  payload: { userId, role }
    CRITICAL: also find if user is currently connected and add them to the room:
      const targetSockets = await this.server.in(`user:${event.userId}`).fetchSockets();
      for (const s of targetSockets) s.join(`channel:${event.channelId}`);

  @EventPattern('comm.member.removed')
    to: `channel:${event.channelId}`  emit: 'member:removed'  payload: { userId }
    CRITICAL: also remove user from Socket.io room:
      const targetSockets = await this.server.in(`user:${event.userId}`).fetchSockets();
      for (const s of targetSockets) s.leave(`channel:${event.channelId}`);

  @EventPattern('comm.voice.room_created')
    to: `channel:${event.channelId}`  emit: 'voice:room_created'  payload: event

  @EventPattern('comm.voice.user_joined')
    to: `channel:${event.channelId}`  emit: 'voice:user_joined'  payload: { userId, roomId, userName }

  @EventPattern('comm.voice.user_left')
    to: `channel:${event.channelId}`  emit: 'voice:user_left'  payload: { userId, roomId }

  @EventPattern('comm.voice.room_ended')
    to: `channel:${event.channelId}`  emit: 'voice:room_ended'  payload: { roomId }

  @EventPattern('comm.voice.user_muted')
    to: `channel:${event.channelId}`  emit: 'voice:user_muted'  payload: { userId, isMuted: true }

  @EventPattern('comm.notification.needed')
    Logic: find all channel members who are NOT currently in `channel:{channelId}` Socket.io room
    For each offline/not-viewing member: emit to notif-svc for FCM push
    (This avoids pushing to people who are actively viewing the channel)
```

---

## QUICK REFERENCE — Build Order & What to Test After Each Task

```
TASK 01 — Test: docker-compose up comm-postgres → psql → \dt shows all 5 tables
TASK 02 — Test: unit test channelSvc.create() + addMember() + getOrCreateDM()
TASK 03 — Test: unit test msgSvc.send() → verify NATS event emitted + message saved
TASK 04 — Test: voiceSvc.createRoom() + joinRoom() → returns valid JWT token
TASK 05 — Test: publish NATS 'org.registered' manually → verify #general + #announcements created in DB
TASK 06 — Test: all @MessagePattern handlers respond correctly to send() calls
TASK 07 — Test: POST /channels → 201 with channel; GET /channels → list with unread counts
TASK 08 — Test: WebSocket client connects → automatically joins channel rooms; send message → client receives 'message:new'

FULL INTEGRATION TEST (after all 8 tasks):
  1. Create org via API → verify #general + #announcements exist in DB
  2. Create team → verify #team-{name} created + all members added
  3. Add member to team → verify they appear in channel_members
  4. Remove member → verify removed from channel_members + message history kept
  5. Delete team → verify channel is_archived=true
  6. Send message → verify WebSocket delivers to all connected clients
  7. Create voice room → verify token returned + Socket.io voice:room_created fires
  8. Join voice room → verify participant inserted + voice:user_joined fires
```