import { Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { createHash, timingSafeEqual } from 'crypto';
import { Repository } from 'typeorm';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  listLivekitParticipants,
  mergeLivekitRoomMetadata,
  muteLivekitPublishedTrack,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  updateLivekitParticipantPermissions,
  type LivekitConfig,
} from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import {
  SCREEN_SHARE_POLICIES,
  type ScreenSharePolicy,
} from '../constants/meeting.enums';
import { verifyHostSecret } from '../utils/host-secret.util';
import {
  isUuid,
  parseLivekitIdentity,
} from '../utils/livekit-identity.util';
import { RedisService } from './redis.service';
import { MeetingSessionService } from './meeting-session.service';
import { MeetingHostService } from './meeting-host.service';
import { MeetingBanService } from './meeting-ban.service';
import {
  allowScreenShareTakeover,
  canRoleShareScreen,
  computeMeetingPublishSources,
  isScreenShareSource,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';
import {
  CLAIM_PRESENTER_LUA,
  RELEASE_PRESENTER_LUA,
} from './meeting-screen-share.lua';
import { primaryLivekitIdentity } from './meeting-session.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

export const MEETING_PRESENTER_PREFIX = 'meeting:presenter:';
const PRESENTER_TTL_SEC = (4 * 60 + 10) * 60;

export function meetingPresenterKey(meetingId: string): string {
  return `${MEETING_PRESENTER_PREFIX}${meetingId}`;
}

function meetingRefreshSecretKey(meetingId: string, participantId: string): string {
  return `meeting:refresh-secret:${meetingId}:${participantId}`;
}

function meetingBansKey(meetingId: string): string {
  return `meeting:bans:${meetingId}`;
}

export interface ScreenShareActorInput {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  hostSecret?: string;
  sessionId?: string;
  participantId?: string;
  sessionSecret?: string;
}

export interface ScreenSharePolicyPatch {
  screenSharePolicy?: ScreenSharePolicy;
  allowScreenShareTakeover?: boolean;
}

@Injectable()
export class MeetingScreenShareService {
  private readonly logger = new Logger(MeetingScreenShareService.name);
  private readonly livekit: LivekitConfig;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly redis: RedisService,
    private readonly sessionService: MeetingSessionService,
    @Inject(forwardRef(() => MeetingHostService))
    private readonly hostService: MeetingHostService,
    @Optional() private readonly banService?: MeetingBanService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
  }

  async getPresenterIdentity(meetingId: string): Promise<string | null> {
    const value = await this.redis.get(meetingPresenterKey(meetingId));
    return value?.trim() ? value : null;
  }

  async claim(input: ScreenShareActorInput) {
    const { meeting, participant, identity, role, isModerator } =
      await this.resolveActor(input);
    const policy = resolveScreenSharePolicy(meeting.settings);
    if (!canRoleShareScreen(role, policy)) {
      throw new RpcException({
        code: 'SCREEN_SHARE_NOT_ALLOWED',
        message: 'Screen sharing is not allowed for your role',
      });
    }

    const result = await this.evalClaim(
      meeting.id,
      identity,
      isModerator,
      allowScreenShareTakeover(meeting.settings),
    );
    const status = result[0];
    if (status === 'busy') {
      throw new RpcException({
        code: 'SCREEN_SHARE_BUSY',
        message: 'Another participant is sharing their screen',
        activePresenterIdentity: result[1] || null,
      });
    }

    const previous = result[2]?.trim() || null;
    if (status === 'takeover' && previous && previous !== identity) {
      await this.stopPresenter(meeting, previous, 'takeover');
    }
    await this.publishPresenter(meeting, identity);
    return {
      status: status === 'takeover' ? 'takeover' : 'claimed',
      activePresenterIdentity: identity,
      previousPresenterIdentity: previous,
      participantId: participant.id,
    };
  }

  async release(input: ScreenShareActorInput) {
    const { meeting, identity } = await this.resolveActor(input);
    const released = await this.evalRelease(meeting.id, identity, false);
    if (released[0] === 'denied') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the current presenter can release screen share',
      });
    }
    if (released[0] === 'released') {
      await this.publishPresenter(meeting, null);
    }
    return {
      status: released[0],
      activePresenterIdentity: null,
    };
  }

  async stopByHost(input: ScreenShareActorInput) {
    const meeting = await this.requireHostMeeting(input);
    const current = await this.getPresenterIdentity(meeting.id);
    await this.evalRelease(meeting.id, current ?? '', true);
    if (current) {
      await this.stopPresenter(meeting, current, 'host_stopped');
    }
    await this.publishPresenter(meeting, null);
    return {
      status: 'stopped',
      previousPresenterIdentity: current,
      activePresenterIdentity: null,
    };
  }

  async patchPolicy(
    input: ScreenShareActorInput,
    patch: ScreenSharePolicyPatch,
  ) {
    const meeting = await this.requireHostMeeting(input);
    const nextPolicy =
      patch.screenSharePolicy !== undefined
        ? patch.screenSharePolicy
        : resolveScreenSharePolicy(meeting.settings);
    if (
      patch.screenSharePolicy !== undefined &&
      !SCREEN_SHARE_POLICIES.includes(patch.screenSharePolicy)
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid screenSharePolicy',
      });
    }
    meeting.settings = {
      ...meeting.settings,
      screenSharePolicy: nextPolicy,
      allowScreenShareTakeover:
        patch.allowScreenShareTakeover !== undefined
          ? patch.allowScreenShareTakeover
          : allowScreenShareTakeover(meeting.settings),
    };
    await this.meetingRepo.save(meeting);
    await this.refreshAllPublishGrants(meeting);
    await this.reconcilePresenter(meeting);
    await sendLivekitRoomData(
      this.livekit,
      meeting.livekitRoom,
      {
        type: 'meeting.screen_share.policy_changed',
        meetingId: meeting.id,
        screenSharePolicy: meeting.settings.screenSharePolicy,
        allowScreenShareTakeover: meeting.settings.allowScreenShareTakeover,
      },
      MEETING_CONTROL_TOPIC,
    ).catch(() => undefined);
    return {
      settings: meeting.settings,
      activePresenterIdentity: await this.getPresenterIdentity(meeting.id),
    };
  }

  async onTrackPublished(
    meeting: Meeting,
    identity: string,
    source: unknown,
    trackSid?: string,
  ): Promise<void> {
    if (!isScreenShareSource(source) || !identity) return;
    const presenter = await this.getPresenterIdentity(meeting.id);
    const allowed = await this.identityMayShare(meeting, identity);
    if (presenter === identity && allowed) return;
    await this.stopScreenTracks(meeting, identity, trackSid);
    await sendLivekitRoomData(
      this.livekit,
      meeting.livekitRoom,
      {
        type: MEETING_CONTROL_TYPES.SCREEN_SHARE_STOP,
        meetingId: meeting.id,
        reason: presenter && presenter !== identity ? 'takeover' : 'policy',
        legacyReason: presenter && presenter !== identity ? 'not_presenter' : 'forbidden',
        activePresenterIdentity: presenter,
      },
      MEETING_CONTROL_TOPIC,
      [identity],
    ).catch(() => undefined);
    if (presenter === identity && !allowed) {
      await this.releaseIdentity(meeting, identity);
    }
  }

  async onTrackUnpublished(
    meeting: Meeting,
    identity: string,
    source: unknown,
  ): Promise<void> {
    if (!isScreenShareSource(source) || !identity) return;
    const presenter = await this.getPresenterIdentity(meeting.id);
    if (presenter !== identity) return;
    if (await this.identityStillSharing(meeting, identity)) return;
    await this.releaseIdentity(meeting, identity);
  }

  async onPresenterLeft(meeting: Meeting, identity: string): Promise<void> {
    if (!identity) return;
    const presenter = await this.getPresenterIdentity(meeting.id);
    if (presenter !== identity) return;
    await this.releaseIdentity(meeting, identity);
  }

  async clearPresenter(meetingId: string): Promise<void> {
    await this.redis.del(meetingPresenterKey(meetingId)).catch(() => undefined);
  }

  async reconcilePresenter(meeting: Meeting): Promise<void> {
    const presenter = await this.getPresenterIdentity(meeting.id);
    if (!presenter) {
      await this.writeMetadata(meeting, null);
      return;
    }
    const allowed = await this.identityMayShare(meeting, presenter);
    const live = await this.sessionService.listParticipants(meeting.id);
    const stillInRoom = live.some((p) => p.identity === presenter);
    if (!allowed || !stillInRoom) {
      await this.evalRelease(meeting.id, presenter, true);
      if (stillInRoom) {
        await this.stopPresenter(meeting, presenter, 'policy');
      }
      await this.publishPresenter(meeting, null);
    }
  }

  private async releaseIdentity(meeting: Meeting, identity: string) {
    const released = await this.evalRelease(meeting.id, identity, false);
    if (released[0] === 'released' || released[0] === 'empty') {
      await this.publishPresenter(meeting, null);
    }
  }

  private async evalClaim(
    meetingId: string,
    identity: string,
    isModerator: boolean,
    takeover: boolean,
  ): Promise<[string, string, string]> {
    const raw = (await this.redis.eval(
      CLAIM_PRESENTER_LUA,
      [meetingPresenterKey(meetingId)],
      [identity, takeover ? '1' : '0', isModerator ? '1' : '0', PRESENTER_TTL_SEC],
    )) as unknown;
    const rows = Array.isArray(raw) ? raw.map((v) => String(v ?? '')) : [];
    return [rows[0] ?? 'busy', rows[1] ?? '', rows[2] ?? ''];
  }

  private async evalRelease(
    meetingId: string,
    identity: string,
    force: boolean,
  ): Promise<[string, string]> {
    const raw = (await this.redis.eval(
      RELEASE_PRESENTER_LUA,
      [meetingPresenterKey(meetingId)],
      [identity, force ? '1' : '0'],
    )) as unknown;
    const rows = Array.isArray(raw) ? raw.map((v) => String(v ?? '')) : [];
    return [rows[0] ?? 'empty', rows[1] ?? ''];
  }

  private async publishPresenter(
    meeting: Meeting,
    identity: string | null,
  ): Promise<void> {
    await this.writeMetadata(meeting, identity);
    await sendLivekitRoomData(
      this.livekit,
      meeting.livekitRoom,
      {
        type: MEETING_CONTROL_TYPES.PRESENTER_CHANGED,
        meetingId: meeting.id,
        activePresenterIdentity: identity,
        participantId: identity
          ? (await this.sessionService.listParticipants(meeting.id)).find(
              (row) => row.identity === identity,
            )?.participantId ?? null
          : null,
      },
      MEETING_CONTROL_TOPIC,
    ).catch((err) => {
      this.logger.warn(
        `presenter_changed broadcast failed: ${(err as Error).message}`,
      );
    });
  }

  private async writeMetadata(
    meeting: Meeting,
    identity: string | null,
  ): Promise<void> {
    try {
      await mergeLivekitRoomMetadata(this.livekit, meeting.livekitRoom, {
        activePresenterIdentity: identity,
      });
    } catch (err) {
      this.logger.warn(
        `Room metadata update failed: ${(err as Error).message}`,
      );
    }
  }

  private async stopPresenter(
    meeting: Meeting,
    identity: string,
    reason: string,
  ): Promise<void> {
    await sendLivekitRoomData(
      this.livekit,
      meeting.livekitRoom,
      {
        type: MEETING_CONTROL_TYPES.SCREEN_SHARE_STOP,
        meetingId: meeting.id,
        reason,
      },
      MEETING_CONTROL_TOPIC,
      [identity],
    ).catch(() => undefined);
    await this.stopScreenTracks(meeting, identity);
  }

  private async stopScreenTracks(
    meeting: Meeting,
    identity: string,
    trackSid?: string,
  ): Promise<void> {
    try {
      if (trackSid) {
        await muteLivekitPublishedTrack(
          this.livekit,
          meeting.livekitRoom,
          identity,
          trackSid,
          true,
        );
      }
      const participants = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
      const participant = participants.find((p) => p.identity === identity);
      const tracks =
        ((participant?.tracks as Array<Record<string, unknown>> | undefined) ??
          []) as Array<Record<string, unknown>>;
      for (const track of tracks) {
        if (!isScreenShareSource(track.source ?? track.sourceName)) continue;
        const sid = String(track.sid ?? '');
        if (!sid || sid === trackSid) continue;
        await muteLivekitPublishedTrack(
          this.livekit,
          meeting.livekitRoom,
          identity,
          sid,
          true,
        );
      }
    } catch (err) {
      this.logger.warn(
        `Stop screen track failed for ${identity}: ${(err as Error).message}`,
      );
    }
  }

  private async identityStillSharing(
    meeting: Meeting,
    identity: string,
  ): Promise<boolean> {
    try {
      const participants = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
      const participant = participants.find((p) => p.identity === identity);
      const tracks =
        ((participant?.tracks as Array<Record<string, unknown>> | undefined) ??
          []) as Array<Record<string, unknown>>;
      return tracks.some((track) => {
        if (!isScreenShareSource(track.source ?? track.sourceName)) return false;
        return track.muted !== true;
      });
    } catch {
      return false;
    }
  }

  private async identityMayShare(
    meeting: Meeting,
    identity: string,
  ): Promise<boolean> {
    const participant = await this.participantForIdentity(meeting.id, identity);
    if (!participant) return false;
    const role = await this.effectiveRole(meeting.id, participant);
    return canRoleShareScreen(role, resolveScreenSharePolicy(meeting.settings));
  }

  private async refreshAllPublishGrants(meeting: Meeting): Promise<void> {
    const live = await this.sessionService.listParticipants(meeting.id);
    const moderation = await this.sessionService.getModerationState(meeting.id);
    for (const row of live) {
      const participant = await this.participantRepo.findOne({
        where: { id: row.participantId, meetingId: meeting.id },
      });
      if (!participant) continue;
      const role = await this.effectiveRole(meeting.id, participant);
      const sources = computeMeetingPublishSources({
        role,
        allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
        mutedByHost: moderation.mutedByHost.includes(participant.id),
        screenSharePolicy: resolveScreenSharePolicy(meeting.settings),
      });
      try {
        await updateLivekitParticipantPermissions(
          this.livekit,
          meeting.livekitRoom,
          row.identity,
          sources.includes('microphone'),
          sources,
        );
      } catch (err) {
        this.logger.warn(
          `Grant refresh failed for ${row.identity}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async resolveActor(input: ScreenShareActorInput): Promise<{
    meeting: Meeting;
    participant: MeetingParticipant;
    identity: string;
    role: string;
    isModerator: boolean;
  }> {
    const meeting = await this.resolveMeeting(input);
    this.assertMeetingLive(meeting);
    if (input.userId && !input.sessionId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'sessionId is required',
      });
    }
    const participant = await this.resolveParticipant(meeting, input);
    await this.assertNotBanned(meeting.id, participant);
    const identity = await this.resolveIdentity(meeting, participant, input);
    const role = await this.effectiveRole(meeting.id, participant);
    return {
      meeting,
      participant,
      identity,
      role,
      isModerator: role === 'host' || role === 'co_host',
    };
  }

  private async requireHostMeeting(
    input: ScreenShareActorInput,
  ): Promise<Meeting> {
    const meeting = await this.resolveMeeting(input);
    this.assertMeetingLive(meeting);
    if (input.hostSecret) {
      if (!verifyHostSecret(input.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return meeting;
    }
    if (input.taskioIdentityId) {
      if (
        await this.hostService.taskioIdentityCanModerate(
          meeting,
          input.taskioIdentityId,
        )
      ) {
        return meeting;
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    if (input.userId) {
      if (await this.hostService.userCanModerate(meeting, input.userId)) {
        return meeting;
      }
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host can perform this action',
    });
  }

  private async resolveMeeting(input: ScreenShareActorInput): Promise<Meeting> {
    if (input.joinToken) {
      return resolveMeetingFromJoinToken(this.meetingRepo, input.joinToken);
    }
    if (!input.meetingId || !isUuid(input.meetingId)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'meetingId is required',
      });
    }
    const where = input.orgId
      ? { id: input.meetingId, organizationId: input.orgId }
      : { id: input.meetingId };
    const meeting = await this.meetingRepo.findOne({ where });
    if (!meeting) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting not found',
      });
    }
    return meeting;
  }

  private assertMeetingLive(meeting: Meeting): void {
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'This meeting is not live',
      });
    }
  }

  private async resolveParticipant(
    meeting: Meeting,
    input: ScreenShareActorInput,
  ): Promise<MeetingParticipant> {
    if (input.hostSecret) {
      if (!verifyHostSecret(input.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
      return this.requireHostParticipant(meeting);
    }
    if (input.userId) {
      const row = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: input.userId },
      });
      if (!row) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Participant not found',
        });
      }
      return row;
    }
    if (input.taskioIdentityId) {
      const row = await this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: input.taskioIdentityId,
        },
      });
      if (!row) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Participant not found',
        });
      }
      return row;
    }
    const participantId = input.participantId?.trim();
    if (!participantId || !isUuid(participantId)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'participantId is required',
      });
    }
    const row = await this.participantRepo.findOne({
      where: { id: participantId, meetingId: meeting.id },
    });
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found',
      });
    }
    if (!input.sessionSecret) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'sessionSecret is required',
      });
    }
    const ok = await this.verifyRefreshSecret(
      meeting.id,
      participantId,
      input.sessionSecret,
    );
    if (!ok) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid session secret',
      });
    }
    return row;
  }

  private async requireHostParticipant(
    meeting: Meeting,
  ): Promise<MeetingParticipant> {
    const hostState = await this.hostService.getHostState(meeting.id);
    const host =
      (hostState?.activeHostParticipantId
        ? await this.participantRepo.findOne({
            where: {
              id: hostState.activeHostParticipantId,
              meetingId: meeting.id,
            },
          })
        : null) ??
      (await this.participantRepo.findOne({
        where: { meetingId: meeting.id, role: 'host' },
      }));
    if (!host) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Host participant not found',
      });
    }
    return host;
  }

  private async resolveIdentity(
    meeting: Meeting,
    participant: MeetingParticipant,
    input: ScreenShareActorInput,
  ): Promise<string> {
    if (input.sessionId) {
      const device = await this.sessionService.getDeviceBySessionId(
        meeting.id,
        input.sessionId,
      );
      if (!device || device.participantId !== participant.id) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Device session not found for this participant',
        });
      }
      if (device.identity) return device.identity;
    }
    const roster = await this.sessionService.listParticipants(meeting.id);
    const live = roster.find((p) => p.participantId === participant.id);
    if (live?.identity) return live.identity;
    if (participant.identityType === 'GUEST') return `guest-${participant.id}`;
    if (participant.role === 'host') return `host-${participant.id}`;
    if (participant.userId) return primaryLivekitIdentity(participant.userId);
    return `user-${participant.id}`;
  }

  private async participantForIdentity(
    meetingId: string,
    identity: string,
  ): Promise<MeetingParticipant | null> {
    const roster = await this.sessionService.listParticipants(meetingId);
    const live = roster.find((p) => p.identity === identity);
    if (live?.participantId) {
      return this.participantRepo.findOne({
        where: { id: live.participantId, meetingId },
      });
    }
    const parsed = parseLivekitIdentity(identity);
    if (parsed.participantId && isUuid(parsed.participantId)) {
      return this.participantRepo.findOne({
        where: { id: parsed.participantId, meetingId },
      });
    }
    if (parsed.userId && isUuid(parsed.userId)) {
      return this.participantRepo.findOne({
        where: { meetingId, userId: parsed.userId },
      });
    }
    return null;
  }

  private async effectiveRole(
    meetingId: string,
    participant: MeetingParticipant,
  ): Promise<string> {
    if (await this.hostService.isActiveHostParticipant(meetingId, participant.id)) {
      return 'host';
    }
    return participant.role;
  }

  private async assertNotBanned(
    meetingId: string,
    participant: MeetingParticipant,
  ): Promise<void> {
    if (this.banService) {
      await this.banService.assertNotBanned(meetingId, participant);
    } else {
      const keys = [
        participant.id,
        participant.userId,
        participant.taskioIdentityId,
        participant.identityType === 'GUEST' ? `guest-${participant.id}` : null,
        participant.role === 'host' ? `host-${participant.id}` : null,
      ].filter((value): value is string => Boolean(value));
      for (const member of keys) {
        const banned = await this.redis
          .sismember(meetingBansKey(meetingId), member)
          .catch(() => false);
        if (banned) {
          throw new RpcException({
            code: 'PARTICIPANT_BANNED',
            message: 'You are banned from this meeting',
          });
        }
      }
    }
    const roster = await this.sessionService.listParticipants(meetingId);
    const live = roster.some((p) => p.participantId === participant.id);
    if (!live) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Join the meeting before sharing your screen',
      });
    }
  }

  private async verifyRefreshSecret(
    meetingId: string,
    participantId: string,
    secret: string,
  ): Promise<boolean> {
    const stored = await this.redis.get(
      meetingRefreshSecretKey(meetingId, participantId),
    );
    if (!stored) return false;
    const actual = createHash('sha256').update(secret).digest('hex');
    const a = Buffer.from(stored, 'utf8');
    const b = Buffer.from(actual, 'utf8');
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  }
}
