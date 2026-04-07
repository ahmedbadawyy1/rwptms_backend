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
      });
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

    const leftRoomIds = await this.leaveOtherActiveVoiceRooms(userId, room.id);

    const token = await this.generateLivekitToken(room.livekitRoom!, userId, userName, role);

    const existing = await this.participantRepo.findOne({ where: { roomId, userId } });
    if (!existing || existing.leftAt !== null) {
      await this.participantRepo.save(
        this.participantRepo.create({ roomId, userId }),
      );
    }

    this.eventClient.emit('comm.voice.user_joined', {
      userId,
      roomId,
      channelId: room.channelId,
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
    });

    // Discord-style: do not auto-end the room when the last person leaves.
    // Refresh / tab close would otherwise end the room for everyone. End only via `endRoom`.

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
      });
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

    const isManager = ['manager', 'org_admin', 'super_admin'].includes(role);
    const isCreator = room.createdBy === requesterId;

    if (!isManager && !isCreator) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Only the creator or a manager can end this room' });
    }

    await this.roomRepo.update(roomId, { isActive: false, endedAt: new Date() });

    this.eventClient.emit('comm.voice.room_ended', {
      roomId,
      channelId: room.channelId,
    });

    return { success: true };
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

  async handleWebhook(event: {
    event: string;
    room?: { name: string };
    participant?: { identity: string };
  }): Promise<void> {
    if (!event.room?.name) return;

    const room = await this.roomRepo.findOne({ where: { livekitRoom: event.room.name } });
    if (!room) return;

    if (event.event === 'room_finished') {
      await this.roomRepo.update(room.id, { isActive: false, endedAt: new Date() });
    }
  }

  private async generateLivekitToken(
    livekitRoom: string,
    userId: string,
    userName: string,
    role: string,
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

      const isManager = ['manager', 'org_admin', 'super_admin'].includes(role);

      at.addGrant({
        room: livekitRoom,
        roomJoin: true,
        canPublish: true,
        canSubscribe: true,
        canPublishData: isManager,
      });

      return at.toJwt();
    } catch (err) {
      this.logger.error('Livekit SDK not available or token generation failed', err as Error);
      throw new RpcException({ code: 'LIVEKIT_ERROR', message: 'Voice service unavailable' });
    }
  }
}
