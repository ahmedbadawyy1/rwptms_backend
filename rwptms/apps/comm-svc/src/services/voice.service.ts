import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { ClientProxy } from '@nestjs/microservices';
import { randomUUID } from 'crypto';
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
    this.livekitApiKey = pickNonEmpty(
      this.config,
      'LIVEKIT_API_KEY',
      LIVEKIT_DEV_KEY,
    );
    this.livekitApiSecret = pickNonEmpty(
      this.config,
      'LIVEKIT_API_SECRET',
      LIVEKIT_DEV_SECRET,
    );
    this.livekitWsUrl = pickNonEmpty(
      this.config,
      'LIVEKIT_WS_URL',
      'ws://localhost:7880',
    );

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

  async joinRoom(
    roomId: string,
    userId: string,
    userName: string,
    role: string,
  ): Promise<{ livekitToken: string; livekitWsUrl: string }> {
    const room = await this.roomRepo.findOne({ where: { id: roomId } });
    if (!room) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Voice room not found' });
    }
    if (!room.isActive) {
      throw new RpcException({ code: 'ROOM_ENDED', message: 'Voice room has ended' });
    }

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

    return { livekitToken: token, livekitWsUrl: this.livekitWsUrl };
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
