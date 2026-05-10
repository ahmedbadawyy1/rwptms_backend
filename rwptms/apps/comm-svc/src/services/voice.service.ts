import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'crypto';
import { getRequiredConfig } from '@rwptms/shared';
import { VoiceRoom } from '../entities/voice-room.entity';
import { VoiceParticipant } from '../entities/voice-participant.entity';
import { ChannelService } from './channel.service';

/** Must match `keys:` in repo root `livekit.yaml` for local Docker Livekit. */
const LIVEKIT_DEV_KEY = 'devkey';
const LIVEKIT_DEV_SECRET = 'devkey_secret_change_me';

function httpOriginFromWsUrl(wsUrl: string): string {
  try {
    const u = new URL(wsUrl);
    if (u.protocol === 'wss:') {
      u.protocol = 'https:';
    } else if (u.protocol === 'ws:') {
      u.protocol = 'http:';
    }
    return u.origin;
  } catch {
    return wsUrl
      .replace(/^wss:/i, 'https:')
      .replace(/^ws:/i, 'http:');
  }
}

function pickNonEmpty(
  config: ConfigService,
  key: string,
  fallback: string,
): string {
  const v = config.get<string>(key);
  const t = typeof v === 'string' ? v.trim() : '';
  return t || fallback;
}

@Injectable()
export class VoiceService {
  private readonly logger = new Logger(VoiceService.name);

  private readonly livekitApiKey: string;
  private readonly livekitApiSecret: string;
  private readonly livekitWsUrl: string;
  private readonly livekitHttpUrl: string;
  /** When the last participant leaves, the room auto-ends after 30s unless someone joins. */
  private readonly autoEndTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly config: ConfigService,
    private readonly channelService: ChannelService,
    @InjectRepository(VoiceRoom)
    private readonly roomRepo: Repository<VoiceRoom>,
    @InjectRepository(VoiceParticipant)
    private readonly participantRepo: Repository<VoiceParticipant>,
    @Inject('EVENT_CLIENT')
    private readonly eventClient: ClientProxy,
  ) {
    this.livekitApiKey =
      pickNonEmpty(this.config, 'LIVEKIT_API_KEY', '') ||
      getRequiredConfig(this.config, 'LIVEKIT_API_KEY', {
        productionOnly: true,
        fallback: LIVEKIT_DEV_KEY,
      });
    this.livekitApiSecret =
      pickNonEmpty(this.config, 'LIVEKIT_API_SECRET', '') ||
      getRequiredConfig(this.config, 'LIVEKIT_API_SECRET', {
        productionOnly: true,
        fallback: LIVEKIT_DEV_SECRET,
      });
    this.livekitWsUrl =
      pickNonEmpty(this.config, 'LIVEKIT_WS_URL', '') ||
      getRequiredConfig(this.config, 'LIVEKIT_WS_URL', {
        productionOnly: true,
        fallback: 'ws://localhost:7880',
      });
    const httpExplicit = pickNonEmpty(this.config, 'LIVEKIT_HTTP_URL', '');
    this.livekitHttpUrl =
      httpExplicit || httpOriginFromWsUrl(this.livekitWsUrl);

    if (
      this.livekitApiSecret === LIVEKIT_DEV_SECRET &&
      process.env.NODE_ENV === 'production'
    ) {
      this.logger.warn(
        'LIVEKIT_API_SECRET is using the dev default; set LIVEKIT_* in production.',
      );
    }
  }

  async createRoom(
    channelId: string,
    organizationId: string,
    name: string,
    createdBy: string,
  ): Promise<{ roomId: string; livekitRoom: string }> {
    const livekitRoom = `rwptms-${organizationId.slice(0, 8)}-${randomUUID()}`;

    const room = await this.roomRepo.save(
      this.roomRepo.create({
        channelId,
        organizationId,
        name,
        livekitRoom,
        isActive: true,
        createdBy,
      }),
    );

    this.eventClient.emit('comm.voice.room_created', {
      room,
      channelId,
      organizationId,
      createdBy,
    });

    return { roomId: room.id, livekitRoom };
  }

  /**
   * One voice session per user (Discord-style): leave every other active participation
   * before joining `keepRoomId`. Emits `comm.voice.user_left` for each.
   */
  private async leaveOtherActiveVoiceRooms(
    userId: string,
    keepRoomId: string,
  ): Promise<string[]> {
    const others = await this.participantRepo
      .createQueryBuilder('p')
      .where('p.user_id = :userId', { userId })
      .andWhere('p.left_at IS NULL')
      .andWhere('p.room_id != :keepRoomId', { keepRoomId })
      .getMany();

    if (others.length === 0) {
      return [];
    }

    const now = new Date();
    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: now })
      .where('user_id = :userId AND left_at IS NULL AND room_id != :keepRoomId', {
        userId,
        keepRoomId,
      })
      .execute();

    const roomIds = [...new Set(others.map((o) => o.roomId))];
    for (const rid of roomIds) {
      const r = await this.roomRepo.findOne({ where: { id: rid } });
      if (!r) continue;
      this.eventClient.emit('comm.voice.user_left', {
        userId,
        roomId: rid,
        channelId: r.channelId,
        organizationId: r.organizationId,
      });
      void this.scheduleAutoEndIfEmpty(rid);
    }

    return roomIds;
  }

  async joinRoom(
    roomId: string,
    userId: string,
    userName: string,
    role: string,
  ): Promise<{
    livekitToken: string;
    livekitWsUrl: string;
    /** Voice rooms this user was removed from (Discord-style: only one call at a time). Disconnect LiveKit for these. */
    leftRoomIds: string[];
  }> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }
    if (!room.isActive) {
      throw new RpcException({ code: 'ROOM_ENDED', message: 'Voice room has ended' });
    }

    const alreadyActive = await this.participantRepo.findOne({
      where: { roomId, userId, leftAt: IsNull() },
    });
    const activeCount = await this.participantRepo.count({
      where: { roomId, leftAt: IsNull() },
    });
    if (!alreadyActive && activeCount >= room.maxParticipants) {
      throw new RpcException({ code: 'ROOM_FULL', message: 'Voice room is full' });
    }

    const leftRoomIds = await this.leaveOtherActiveVoiceRooms(userId, room.id);

    await this.ensureLivekitRoom(room);

    const token = await this.generateLivekitToken(room.livekitRoom!, userId, userName, role);

    let participant = await this.participantRepo.findOne({ where: { roomId, userId } });
    if (participant) {
      participant.leftAt = null;
      participant.joinedAt = new Date();
      await this.participantRepo.save(participant);
    } else {
      await this.participantRepo.save(this.participantRepo.create({ roomId, userId }));
    }

    this.clearAutoEndTimer(roomId);

    this.eventClient.emit('comm.voice.user_joined', {
      userId,
      roomId,
      channelId: room.channelId,
      userName,
      organizationId: room.organizationId,
    });

    return {
      livekitToken: token,
      livekitWsUrl: this.livekitWsUrl,
      leftRoomIds,
    };
  }

  async leaveRoom(roomId: string, userId: string): Promise<{ success: boolean }> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }

    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where('room_id = :roomId AND user_id = :userId AND left_at IS NULL', { roomId, userId })
      .execute();

    this.eventClient.emit('comm.voice.user_left', {
      userId,
      roomId,
      channelId: room.channelId,
      organizationId: room.organizationId,
    });

    void this.scheduleAutoEndIfEmpty(roomId);

    return { success: true };
  }

  /** Leave every active voice session for this user (e.g. user switched text channel — Discord-style). */
  async leaveAllActiveVoiceRoomsForUser(
    userId: string,
  ): Promise<{ leftRoomIds: string[] }> {
    const active = await this.participantRepo.find({
      where: { userId, leftAt: IsNull() },
    });
    if (active.length === 0) {
      return { leftRoomIds: [] };
    }

    const now = new Date();
    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: now })
      .where('user_id = :userId AND left_at IS NULL', { userId })
      .execute();

    const roomIds = [...new Set(active.map((a) => a.roomId))];
    for (const rid of roomIds) {
      const r = await this.roomRepo.findOne({ where: { id: rid } });
      if (!r) continue;
      this.eventClient.emit('comm.voice.user_left', {
        userId,
        roomId: rid,
        channelId: r.channelId,
        organizationId: r.organizationId,
      });
      void this.scheduleAutoEndIfEmpty(rid);
    }

    return { leftRoomIds: roomIds };
  }

  /** Active rooms for a channel — use after page load to restore voice UI. */
  async listActiveVoiceRoomsForChannel(
    channelId: string,
    userId: string,
  ): Promise<VoiceRoom[]> {
    const isMember = await this.channelService.assertMembership(channelId, userId);
    if (!isMember) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Not a member of this channel',
      });
    }
    return this.roomRepo.find({
      where: { channelId, isActive: true },
      order: { createdAt: 'DESC' },
    });
  }

  /**
   * Discord-style sidebar: active voice users per channel.
   * Only channels the user belongs to; avatars/names come from your users API using `userId`.
   */
  async listVoiceActivityForOrg(
    userId: string,
    orgId: string,
  ): Promise<{
    channels: Array<{
      channelId: string;
      participants: Array<{
        userId: string;
        roomId: string;
        isMuted: boolean;
        isVideo: boolean;
      }>;
    }>;
  }> {
    const userChannels = await this.channelService.listChannels(userId, orgId);
    const allowedIds = userChannels.map((c) => c.id);
    if (allowedIds.length === 0) {
      return { channels: [] };
    }

    const rows = (await this.participantRepo.query(
      `
      SELECT vr.channel_id AS "channelId", vr.id AS "roomId", vp.user_id AS "userId",
             vp.is_muted AS "isMuted", vp.is_video AS "isVideo"
      FROM voice_participants vp
      INNER JOIN voice_rooms vr ON vr.id = vp.room_id
      WHERE vp.left_at IS NULL
        AND vr.is_active = true
        AND vr.organization_id = $1
        AND vr.channel_id = ANY($2::uuid[])
      `,
      [orgId, allowedIds],
    )) as Array<{
      channelId: string;
      roomId: string;
      userId: string;
      isMuted: boolean;
      isVideo: boolean;
    }>;

    const byChannel = new Map<
      string,
      Map<
        string,
        {
          userId: string;
          roomId: string;
          isMuted: boolean;
          isVideo: boolean;
        }
      >
    >();

    for (const r of rows) {
      if (!byChannel.has(r.channelId)) {
        byChannel.set(r.channelId, new Map());
      }
      const um = byChannel.get(r.channelId)!;
      if (!um.has(r.userId)) {
        um.set(r.userId, {
          userId: r.userId,
          roomId: r.roomId,
          isMuted: r.isMuted,
          isVideo: r.isVideo,
        });
      }
    }

    const channels = [...byChannel.entries()].map(([channelId, um]) => ({
      channelId,
      participants: [...um.values()],
    }));

    return { channels };
  }

  async endRoom(roomId: string, requesterId: string, role: string): Promise<{ success: boolean }> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }

    const isSystem = requesterId === 'system' && role === 'system';
    const isManager = ['manager', 'org_admin', 'super_admin'].includes(role);
    const isCreator = room.createdBy === requesterId;

    if (!isSystem && !isManager && !isCreator) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Only the creator or a manager can end this room' });
    }

    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where('room_id = :roomId AND left_at IS NULL', { roomId })
      .execute();

    await this.roomRepo.update(roomId, { isActive: false, endedAt: new Date() });
    this.clearAutoEndTimer(roomId);

    await this.deleteLivekitRoom(room.livekitRoom);

    this.eventClient.emit('comm.voice.room_ended', {
      roomId,
      channelId: room.channelId,
      orgId: room.organizationId,
    });

    return { success: true };
  }

  async muteParticipant(
    roomId: string,
    targetUserId: string,
    requesterId: string,
    role: string,
  ): Promise<{ success: boolean }> {
    if (!['manager', 'org_admin', 'super_admin'].includes(role)) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Only managers can mute other participants' });
    }
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }

    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ isMuted: true })
      .where('room_id = :roomId AND user_id = :targetUserId AND left_at IS NULL', {
        roomId,
        targetUserId,
      })
      .execute();

    this.eventClient.emit('comm.voice.user_muted', {
      roomId,
      userId: targetUserId,
      channelId: room.channelId,
      orgId: room.organizationId,
      mutedBy: requesterId,
      isMuted: true,
    });

    return { success: true };
  }

  private clearAutoEndTimer(roomId: string): void {
    const t = this.autoEndTimers.get(roomId);
    if (t) {
      clearTimeout(t);
      this.autoEndTimers.delete(roomId);
    }
  }

  private async scheduleAutoEndIfEmpty(roomId: string): Promise<void> {
    const n = await this.participantRepo.count({ where: { roomId, leftAt: IsNull() } });
    if (n > 0) return;
    this.clearAutoEndTimer(roomId);
    const timer = setTimeout(() => {
      void (async () => {
        this.autoEndTimers.delete(roomId);
        const still = await this.participantRepo.count({ where: { roomId, leftAt: IsNull() } });
        if (still === 0) {
          try {
            await this.endRoom(roomId, 'system', 'system');
          } catch (err) {
            this.logger.warn(`Auto end voice room ${roomId} failed: ${(err as Error).message}`);
          }
        }
      })();
    }, 30_000);
    this.autoEndTimers.set(roomId, timer);
  }

  private async ensureLivekitRoom(room: VoiceRoom): Promise<void> {
    const name = room.livekitRoom;
    if (!name) {
      return;
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { RoomServiceClient } = require('livekit-server-sdk') as {
        RoomServiceClient: new (
          host: string,
          key: string,
          secret: string,
        ) => {
          createRoom: (opts: {
            name: string;
            emptyTimeout?: number;
            departureTimeout?: number;
            maxParticipants?: number;
          }) => Promise<unknown>;
        };
      };
      const client = new RoomServiceClient(
        this.livekitHttpUrl,
        this.livekitApiKey,
        this.livekitApiSecret,
      );
      await client.createRoom({
        name,
        emptyTimeout: 600,
        departureTimeout: 60,
        maxParticipants: room.maxParticipants,
      });
    } catch (err) {
      const msg = (err as Error)?.message ?? String(err);
      if (/already exists|already exist|duplicate|409|exists/i.test(msg)) {
        return;
      }
      this.logger.warn(
        `LiveKit createRoom (${name}) non-fatal: ${msg}; first join may still auto-create the room`,
      );
    }
  }

  private async deleteLivekitRoom(livekitRoom: string | null): Promise<void> {
    if (!livekitRoom) return;
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { RoomServiceClient } = require('livekit-server-sdk') as {
        RoomServiceClient: new (host: string, key: string, secret: string) => {
          deleteRoom: (name: string) => Promise<void>;
        };
      };
      const client = new RoomServiceClient(
        this.livekitHttpUrl,
        this.livekitApiKey,
        this.livekitApiSecret,
      );
      await client.deleteRoom(livekitRoom);
    } catch (err) {
      this.logger.warn(`LiveKit deleteRoom skipped: ${(err as Error).message}`);
    }
  }

  /**
   * Toggle the isScreenSharing flag for a participant.
   * Only one active screen share is enforced: if isSharing=true, all other
   * participants in the same room are cleared first.
   */
  async updateScreenShare(
    roomId: string,
    userId: string,
    isSharing: boolean,
  ): Promise<{ roomId: string; userId: string; isScreenSharing: boolean; channelId: string }> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }
    if (!room.isActive) {
      throw new RpcException({ code: 'ROOM_ENDED', message: 'Voice room has ended' });
    }

    if (isSharing) {
      // Clear any existing screen sharer in this room before setting the new one
      await this.participantRepo
        .createQueryBuilder()
        .update()
        .set({ isScreenSharing: false })
        .where('room_id = :roomId AND is_screen_sharing = true AND user_id != :userId', {
          roomId,
          userId,
        })
        .execute();
    }

    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ isScreenSharing: isSharing })
      .where('room_id = :roomId AND user_id = :userId AND left_at IS NULL', { roomId, userId })
      .execute();

    const event = isSharing ? 'comm.voice.screen_share_started' : 'comm.voice.screen_share_stopped';
    this.eventClient.emit(event, {
      userId,
      roomId,
      channelId: room.channelId,
    });

    return { roomId, userId, isScreenSharing: isSharing, channelId: room.channelId };
  }

  async listParticipants(roomId: string): Promise<VoiceParticipant[]> {
    return this.participantRepo.find({
      where: { roomId },
      order: { joinedAt: 'ASC' },
    });
  }

  /**
   * Record an ICE-level connection diagnostic from a connected client. Fire-and-forget.
   * The client should sample `RTCPeerConnection.getStats()` once it reaches the `connected` state and
   * report the *selected* candidate-pair so we can flag rooms that fall back to TURN/relay or run with
   * high RTT / packet loss. Logs structured + emits NATS event for downstream metric collectors.
   */
  async recordIceDiagnostic(payload: {
    userId: string;
    orgId: string;
    roomId: string;
    /** 'host' | 'srflx' | 'prflx' | 'relay' (server reflexive / peer reflexive / relay over TURN) */
    selectedPairType?: string;
    localCandidateType?: string;
    remoteCandidateType?: string;
    /** 'udp' | 'tcp' | 'tls' */
    protocol?: string;
    rttMs?: number;
    jitterMs?: number;
    packetLossPct?: number;
    bitrateKbps?: number;
    networkType?: string;
    iceConnectionState?: string;
    notes?: string;
  }): Promise<{ ok: boolean }> {
    const room = await this.roomRepo.findOne({ where: { id: payload.roomId } });
    if (!room) {
      return { ok: false };
    }
    if (room.organizationId !== payload.orgId) {
      return { ok: false };
    }

    const reachedRelay = (payload.selectedPairType ?? '').toLowerCase() === 'relay';
    const highRtt =
      typeof payload.rttMs === 'number' && payload.rttMs > 200;
    const highLoss =
      typeof payload.packetLossPct === 'number' && payload.packetLossPct > 5;

    const summary = {
      roomId: payload.roomId,
      channelId: room.channelId,
      userId: payload.userId,
      orgId: payload.orgId,
      selectedPairType: payload.selectedPairType,
      protocol: payload.protocol,
      rttMs: payload.rttMs,
      jitterMs: payload.jitterMs,
      packetLossPct: payload.packetLossPct,
      reachedRelay,
      highRtt,
      highLoss,
    };

    if (reachedRelay || highRtt || highLoss) {
      this.logger.warn(`voice.diagnostic degraded ${JSON.stringify(summary)}`);
    } else {
      this.logger.log(`voice.diagnostic ok ${JSON.stringify(summary)}`);
    }

    this.eventClient.emit('comm.voice.diagnostic_recorded', {
      ...summary,
      localCandidateType: payload.localCandidateType,
      remoteCandidateType: payload.remoteCandidateType,
      bitrateKbps: payload.bitrateKbps,
      networkType: payload.networkType,
      iceConnectionState: payload.iceConnectionState,
      notes: payload.notes,
      ts: Date.now(),
    });

    return { ok: true };
  }

  async handleWebhook(
    rawBody: string,
    authHeader: string | undefined,
    parsedFallback?: Record<string, unknown>,
  ): Promise<void> {
    let event: {
      event: string;
      room?: { name: string };
      participant?: { identity: string };
    };

    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { WebhookReceiver } = require('livekit-server-sdk') as {
        WebhookReceiver: new (key: string, secret: string) => {
          receive: (body: string, auth: string) => Promise<{ event: string; room: { name: string }; participant?: { identity: string } }>;
        };
      };
      const receiver = new WebhookReceiver(this.livekitApiKey, this.livekitApiSecret);
      event = await receiver.receive(rawBody, authHeader ?? '');
    } catch {
      event = parsedFallback as typeof event;
      if (!event?.room?.name) return;
    }

    const room = await this.roomRepo.findOne({ where: { livekitRoom: event.room!.name } });
    if (!room) return;

    if (event.event === 'participant_left' && event.participant?.identity) {
      await this.participantRepo
        .createQueryBuilder()
        .update()
        .set({ leftAt: new Date() })
        .where('room_id = :rid AND user_id = :uid AND left_at IS NULL', {
          rid: room.id,
          uid: event.participant.identity,
        })
        .execute();
      void this.scheduleAutoEndIfEmpty(room.id);
    }

    if (event.event === 'room_finished') {
      await this.roomRepo.update(room.id, { isActive: false, endedAt: new Date() });
      this.eventClient.emit('comm.voice.room_ended', {
        roomId: room.id,
        channelId: room.channelId,
        orgId: room.organizationId,
      });
    }
  }

  private async generateLivekitToken(
    livekitRoom: string,
    userId: string,
    userName: string,
    _role: string,
  ): Promise<string> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { AccessToken } = require('livekit-server-sdk') as {
        AccessToken: new (
          apiKey: string,
          apiSecret: string,
          opts: { identity: string; name: string },
        ) => {
          addGrant: (grant: Record<string, unknown>) => void;
          toJwt: () => Promise<string>;
        };
      };

      const at = new AccessToken(this.livekitApiKey, this.livekitApiSecret, {
        identity: userId,
        name: userName,
      });

      at.addGrant({
        room: livekitRoom,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
      });

      return at.toJwt();
    } catch (err) {
      this.logger.error('Livekit SDK not available or token generation failed', err as Error);
      throw new RpcException({ code: 'LIVEKIT_ERROR', message: 'Voice service unavailable' });
    }
  }
}
