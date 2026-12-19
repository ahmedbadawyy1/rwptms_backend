import { createHash, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  MEETING_REACTIONS_TOPIC,
  MEETING_INTENT_TOPIC,
  MEETING_INTENT_TYPE_PREFIX,
  MEETING_REACTION_EMOJIS,
  mergeLivekitRoomMetadata,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { verifyHostSecret } from '../utils/host-secret.util';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';
import { MeetingHostService } from './meeting-host.service';
import { MeetingSessionService } from './meeting-session.service';
import { RedisService } from './redis.service';
import { isUuid, parseLivekitIdentity } from '../utils/livekit-identity.util';

const REACTION_RATE_LIMIT = 5;
const MEETING_REFRESH_SECRET_PREFIX = 'meeting:refresh-secret:';

export type MeetingActorAccess = {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  participantId?: string;
  sessionSecret?: string;
  hostSecret?: string;
  /** Set only for LiveKit webhook/data paths after identity is resolved. */
  livekitIdentity?: string;
};

@Injectable()
export class MeetingReactionsService {
  private readonly logger = new Logger(MeetingReactionsService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly sessionService: MeetingSessionService,
    private readonly hostService: MeetingHostService,
    private readonly redis: RedisService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  async setHand(
    access: MeetingActorAccess,
    raised: boolean,
  ): Promise<Record<string, unknown>> {
    const { meeting, participant, identity } = await this.requireActor(access);
    const handsRaised = await this.sessionService.setHandRaised(
      meeting.id,
      participant.id,
      raised,
    );
    await this.publishHands(meeting, {
      participantId: participant.id,
      identity,
      raised,
      handsRaised,
    });
    return {
      participantId: participant.id,
      raised,
      handsRaised,
    };
  }

  async lowerAll(access: MeetingActorAccess): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(access);
    const actor = await this.requireActor(access).catch(() => null);
    const handsRaised = await this.sessionService.clearHands(meeting.id);
    await this.publishHands(meeting, {
      type: MEETING_CONTROL_TYPES.HANDS_LOWERED_ALL,
      participantId: null,
      byParticipantId: actor?.participant.id ?? null,
      identity: null,
      raised: false,
      lowerAll: true,
      handsRaised,
    });
    return { handsRaised };
  }

  async sendReaction(
    access: MeetingActorAccess,
    emoji: string,
  ): Promise<Record<string, unknown>> {
    const normalized = (emoji ?? '').trim();
    if (!(MEETING_REACTION_EMOJIS as readonly string[]).includes(normalized)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Unsupported reaction emoji',
      });
    }
    const { meeting, participant, identity } = await this.requireActor(access);
    await this.assertReactionRate(meeting.id, participant.id);
    const payload = {
      type: MEETING_CONTROL_TYPES.REACTION,
      meetingId: meeting.id,
      participantId: participant.id,
      identity,
      emoji: normalized,
    };
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        payload,
        MEETING_REACTIONS_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `Reaction broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }
    return payload;
  }

  /**
   * LiveKit does not emit a `data_received` webhook in current server versions.
   * This path is kept for deployments that forward intent packets to meeting-svc.
   */
  async handleIntent(input: {
    meeting: Meeting;
    identity: string;
    topic?: string | null;
    payload: Record<string, unknown>;
  }): Promise<void> {
    const topic = input.topic ?? '';
    const type = String(input.payload.type ?? '');
    if (
      topic &&
      topic !== MEETING_INTENT_TOPIC &&
      !type.startsWith(MEETING_INTENT_TYPE_PREFIX)
    ) {
      return;
    }
    if (!type.startsWith(MEETING_INTENT_TYPE_PREFIX) && topic !== MEETING_INTENT_TOPIC) {
      return;
    }
    const participant = await this.participantForIdentity(
      input.meeting.id,
      input.identity,
    );
    if (!participant) return;
    const access: MeetingActorAccess = {
      meetingId: input.meeting.id,
      livekitIdentity: input.identity,
    };
    if (type === 'meeting.intent.hand' || type === 'meeting.intent.raise_hand') {
      await this.setHand(access, input.payload.raised !== false);
      return;
    }
    if (type === 'meeting.intent.reaction') {
      await this.sendReaction(access, String(input.payload.emoji ?? ''));
    }
  }

  private async publishHands(
    meeting: Meeting,
    body: Record<string, unknown>,
  ): Promise<void> {
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type:
            body.type === MEETING_CONTROL_TYPES.HANDS_LOWERED_ALL
              ? MEETING_CONTROL_TYPES.HANDS_LOWERED_ALL
              : MEETING_CONTROL_TYPES.HAND_CHANGED,
          meetingId: meeting.id,
          ...body,
        },
        MEETING_REACTIONS_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `Hand broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }
    try {
      await mergeLivekitRoomMetadata(this.livekit, meeting.livekitRoom, {
        handsRaised: body.handsRaised ?? {},
      });
    } catch (err) {
      this.logger.warn(
        `Hand room metadata failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  private async assertReactionRate(
    meetingId: string,
    participantId: string,
  ): Promise<void> {
    const key = `meeting:reaction-rl:${meetingId}:${participantId}`;
    try {
      const count = Number(
        await this.redis.eval(
          `
          local n = redis.call('INCR', KEYS[1])
          if n == 1 then
            redis.call('EXPIRE', KEYS[1], ARGV[1])
          end
          return n
          `,
          [key],
          [1],
        ),
      );
      if (count > REACTION_RATE_LIMIT) {
        throw new RpcException({
          code: 'RATE_LIMITED',
          message: 'Too many reactions',
        });
      }
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.warn(
        `Reaction rate limit unavailable: ${(err as Error).message}`,
      );
    }
  }

  private async requireActor(access: MeetingActorAccess): Promise<{
    meeting: Meeting;
    participant: MeetingParticipant;
    identity: string;
  }> {
    const meeting = await this.resolveMeeting(access);
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Meeting is not live',
      });
    }
    const participant = await this.resolveParticipant(meeting, access);
    const active = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId: participant.id,
      userId: participant.userId ?? undefined,
    });
    if (!active) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You must be in the meeting',
      });
    }
    const roster = await this.sessionService.listParticipants(meeting.id);
    const live = roster.find((row) => row.participantId === participant.id);
    return {
      meeting,
      participant,
      identity: live?.identity ?? participant.id,
    };
  }

  private async requireModerator(access: MeetingActorAccess): Promise<Meeting> {
    const meeting = await this.resolveMeeting(access);
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return meeting;
    }
    if (
      access.userId &&
      (await this.hostService.userCanModerate(meeting, access.userId))
    ) {
      return meeting;
    }
    if (
      access.taskioIdentityId &&
      (await this.hostService.taskioIdentityCanModerate(
        meeting,
        access.taskioIdentityId,
      ))
    ) {
      return meeting;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host or a co-host can perform this action',
    });
  }

  private async resolveMeeting(access: MeetingActorAccess): Promise<Meeting> {
    if (access.joinToken) {
      return resolveMeetingFromJoinToken(this.meetingRepo, access.joinToken, {
        requireJoinable: true,
      });
    }
    if (!access.meetingId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'meetingId or joinToken required',
      });
    }
    const meeting = await this.meetingRepo.findOne({
      where: access.orgId
        ? { id: access.meetingId, organizationId: access.orgId }
        : { id: access.meetingId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
  }

  private async resolveParticipant(
    meeting: Meeting,
    access: MeetingActorAccess,
  ): Promise<MeetingParticipant> {
    if (access.userId) {
      const row = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: access.userId },
      });
      if (!row) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'You must be in the meeting',
        });
      }
      return row;
    }
    if (access.taskioIdentityId) {
      const row = await this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: access.taskioIdentityId,
        },
      });
      if (!row) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'You must be in the meeting',
        });
      }
      return row;
    }
    if (access.livekitIdentity) {
      const row = await this.participantForIdentity(
        meeting.id,
        access.livekitIdentity,
      );
      if (!row) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'You must be in the meeting',
        });
      }
      return row;
    }
    if (access.participantId && access.sessionSecret) {
      const ok = await this.verifyRefreshSecret(
        meeting.id,
        access.participantId,
        access.sessionSecret,
      );
      if (!ok) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid session secret',
        });
      }
      const row = await this.participantRepo.findOne({
        where: { id: access.participantId, meetingId: meeting.id },
      });
      if (!row) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Participant not found',
        });
      }
      return row;
    }
    throw new RpcException({
      code: 'UNAUTHORIZED',
      message: 'Authenticated participant required',
    });
  }

  private async participantForIdentity(
    meetingId: string,
    identity: string,
  ): Promise<MeetingParticipant | null> {
    const roster = await this.sessionService.listParticipants(meetingId);
    const live = roster.find((row) => row.identity === identity);
    if (live) {
      return this.participantRepo.findOne({
        where: { id: live.participantId, meetingId },
      });
    }
    const parsed = parseLivekitIdentity(identity);
    if (parsed?.participantId && isUuid(parsed.participantId)) {
      return this.participantRepo.findOne({
        where: { id: parsed.participantId, meetingId },
      });
    }
    if (parsed?.userId && isUuid(parsed.userId)) {
      return this.participantRepo.findOne({
        where: { meetingId, userId: parsed.userId },
      });
    }
    return null;
  }

  private async verifyRefreshSecret(
    meetingId: string,
    participantId: string,
    secret: string,
  ): Promise<boolean> {
    const stored = await this.redis.get(
      `${MEETING_REFRESH_SECRET_PREFIX}${meetingId}:${participantId}`,
    );
    if (!stored) return false;
    const actual = createHash('sha256').update(secret).digest('hex');
    const a = Buffer.from(stored, 'utf8');
    const b = Buffer.from(actual, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
