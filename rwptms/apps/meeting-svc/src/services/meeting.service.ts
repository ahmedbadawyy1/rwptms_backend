import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { In, IsNull, Not, Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'crypto';
import {
  NATS_PATTERNS,
  deleteLivekitRoom,
  ensureLivekitRoom,
  generateJoinToken,
  generateLivekitToken,
  livekitRoomExists,
  livekitTokenExpiresAtIso,
  resolveLivekitTokenTtlSeconds,
  generatePasscode,
  hashPasscode,
  listLivekitParticipants,
  pickLivekitConfigFromEnv,
  removeLivekitParticipant,
  sendLivekitRoomData,
  MEETING_CONTROL_TYPES,
  type LivekitConfig,
} from '@rwptms/shared';
import {
  computeMeetingMediaDefaults,
  computeMeetingPublishSources,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';

/** Keep nested NATS calls well under the gateway's 8s MEETING_SERVICE RPC budget. */
const NESTED_RPC_TIMEOUT_MS = 3_000;
const USER_DISPLAY_CACHE_TTL_SEC = 300;
const USER_DISPLAY_CACHE_PREFIX = 'meet:profile:';
/** Matches MeetingSessionService default TTL: 4h live window + 10m grace. */
const ROOM_FLAG_TTL_SEC = (4 * 60 + 10) * 60;

export const MEETING_ROOM_RECREATE_PREFIX = 'meeting:room-recreate:';
export const MEETING_ENDED_BY_HOST_PREFIX = 'meeting:ended-by-host:';

export function meetingRoomRecreateKey(meetingId: string): string {
  return `${MEETING_ROOM_RECREATE_PREFIX}${meetingId}`;
}

export function meetingEndedByHostKey(meetingId: string): string {
  return `${MEETING_ENDED_BY_HOST_PREFIX}${meetingId}`;
}

export const MEETING_JOIN_BEFORE_HOST_PREFIX = 'meeting:jbh:';

export function meetingJoinBeforeHostKey(meetingId: string): string {
  return `${MEETING_JOIN_BEFORE_HOST_PREFIX}${meetingId}`;
}

export const MEETING_REFRESH_SECRET_PREFIX = 'meeting:refresh-secret:';
export const MEETING_BANS_PREFIX = 'meeting:bans:';

export function meetingRefreshSecretKey(
  meetingId: string,
  participantId: string,
): string {
  return `${MEETING_REFRESH_SECRET_PREFIX}${meetingId}:${participantId}`;
}

export function meetingBansKey(meetingId: string): string {
  return `${MEETING_BANS_PREFIX}${meetingId}`;
}

export interface RefreshLivekitTokenInput {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  sessionId?: string;
  participantId?: string;
  sessionSecret?: string;
  ticketId?: string;
  ticketSecret?: string;
  hostSecret?: string;
  guestDeviceToken?: string;
}

export function shouldEnsureLivekitRoom(
  status: string,
  roomMissing: boolean,
): boolean {
  return status !== 'live' || roomMissing;
}
import { Meeting, MeetingParticipant } from '../entities';
import {
  DEFAULT_MAX_PARTICIPANTS,
  INSTANT_MEETING_DURATION_MINUTES,
  JOIN_WINDOW_MINUTES_BEFORE,
  PERSONAL_MEET_ORG_ID,
  type MeetingKind,
  type MeetingRecurrenceRule,
  type MeetingSettings,
  type MeetingUpdateScope,
} from '../constants/meeting.enums';
import {
  allocateUniqueMeetingCode,
  normalizeMeetingCode,
} from '../utils/meeting-code.util';
import { verifyHostSecret } from '../utils/host-secret.util';
import {
  isUuid,
  parseLivekitIdentity,
} from '../utils/livekit-identity.util';
import {
  guestDeviceBanKey,
  resolveGuestDevice,
  verifyGuestDeviceToken,
} from '../utils/guest-device.util';
import {
  OrgMeetPolicyService,
  type EffectiveMeetPolicy,
  type OrgMeetPolicyPatch,
} from './org-meet-policy.service';
import { PersonalMeetOrgService } from './personal-meet-org.service';
import {
  buildIcalRrule,
  filterStartsWithinSpawnWindow,
  generateOccurrenceStarts,
  validateRecurrenceRule,
} from '../utils/meeting-recurrence';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';
import { MeetingSessionService } from './meeting-session.service';
import { MeetingBanService } from './meeting-ban.service';
import { MeetingTranscriptionService } from './meeting-transcription.service';
import { MeetingMetricsService } from './meeting-metrics.service';
import { MeetingBreakoutService } from './meeting-breakout.service';
import { logMeetingRtc } from '../utils/meeting-rtc-log';
import {
  MAX_DEVICE_SESSIONS_PER_USER,
  additionalLivekitIdentity,
  primaryLivekitIdentity,
  userIdFromLivekitIdentity,
  type MeetingDevicePlatform,
  type MeetingDeviceSession,
  type MeetingWaitingTicket,
} from './meeting-session.service';
import { AttachmentService } from './attachment.service';
import { MeetingRecordingService } from './meeting-recording.service';
import {
  MeetingIdentityService,
  type JoinIdentityContext,
} from './meeting-identity.service';
import { MeetingHostService } from './meeting-host.service';
import { RedisService } from './redis.service';
import { meetingAccessPolicy } from './meeting-access-policy.util';
import { assertMeetingPasscode } from './meeting-passcode-lockout';

export type MeetingJoinMode = 'auto' | 'switch' | 'additional';

export interface JoinDeviceInput {
  label?: string;
  platform?: MeetingDevicePlatform;
}

export interface JoinAuthenticatedOptions {
  passcode?: string;
  mode?: MeetingJoinMode;
  device?: JoinDeviceInput;
  callerKey?: string;
}

export interface CreateMeetingInput {
  title: string;
  description?: string | null;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  reminderEmail15MinBefore?: boolean;
  participantUserIds?: string[];
  externalEmails?: string[];
  settings?: MeetingSettings;
  linkedTaskIds?: string[];
  recordingUrl?: string | null;
  recordingDurationSec?: number | null;
  recurrence?: MeetingRecurrenceRule;
  waitingRoomEnabled?: boolean;
}

export interface CreateInstantMeetingInput {
  title?: string;
  passcodeEnabled?: boolean;
  waitingRoomEnabled?: boolean;
  muteOnEntry?: boolean;
  joinBeforeHost?: boolean;
  maxParticipants?: number;
  participantUserIds?: string[];
  externalEmails?: string[];
}

export interface CreatePublicInstantInput {
  title?: string;
  displayName?: string;
  passcodeEnabled?: boolean;
  waitingRoomEnabled?: boolean;
  muteOnEntry?: boolean;
  joinBeforeHost?: boolean;
  maxParticipants?: number;
}

export interface CreatePublicScheduledInput {
  title?: string;
  displayName?: string;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  waitingRoomEnabled?: boolean;
  muteOnEntry?: boolean;
  joinBeforeHost?: boolean;
  maxParticipants?: number;
}

export interface HostAccessOpts {
  userId?: string;
  orgId?: string;
  hostSecret?: string;
  taskioIdentityId?: string;
  participantId?: string;
  sessionSecret?: string;
}

export interface UpdateMeetingInput {
  title?: string;
  description?: string | null;
  startsAt?: string;
  endsAt?: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  reminderEmail15MinBefore?: boolean;
  settings?: MeetingSettings;
  linkedTaskIds?: string[];
  recordingUrl?: string | null;
  recordingDurationSec?: number | null;
  /** `this` = one occurrence; `series` = anchor + future scheduled children. */
  scope?: MeetingUpdateScope;
}

export interface MeetingEventContext {
  joinUrl: string;
  passcode?: string | null;
  hostName: string;
  orgName: string;
}

@Injectable()
export class MeetingService {
  private readonly logger = new Logger(MeetingService.name);
  private readonly livekit: LivekitConfig;
  private readonly publicAppUrl: string;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    private readonly sessionService: MeetingSessionService,
    private readonly attachmentService: AttachmentService,
    private readonly meetingRecordingService: MeetingRecordingService,
    private readonly orgMeetPolicyService: OrgMeetPolicyService,
    private readonly personalMeetOrgService: PersonalMeetOrgService,
    private readonly meetingIdentityService: MeetingIdentityService,
    private readonly hostService: MeetingHostService,
    private readonly redis: RedisService,
    @Optional() private readonly banService?: MeetingBanService,
    @Optional()
    private readonly transcriptionService?: MeetingTranscriptionService,
    @Optional() private readonly metrics?: MeetingMetricsService,
    @Optional() private readonly breakoutService?: MeetingBreakoutService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
    this.publicAppUrl =
      this.config.get<string>('PUBLIC_APP_URL') ?? 'http://localhost:5173';
  }

  buildJoinUrl(joinToken: string): string {
    return `${this.publicAppUrl.replace(/\/$/, '')}/meet/join/${joinToken}`;
  }

  serializeMeetingPublic(
    meeting: Meeting,
    joinToken?: string | null,
  ): Record<string, unknown> {
    return this.serializeMeeting(meeting, null, joinToken ?? meeting.joinToken);
  }

  private async getSeriesJoinToken(meeting: Meeting): Promise<string> {
    if (meeting.joinToken) return meeting.joinToken;
    if (!meeting.seriesId) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting join link is unavailable',
      });
    }
    const anchor = await this.meetingRepo.findOne({
      where: { id: meeting.seriesId },
    });
    if (!anchor?.joinToken) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting join link is unavailable',
      });
    }
    return anchor.joinToken;
  }

  private async resolveJoinTokens(
    meetings: Meeting[],
  ): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const missingSeriesIds = new Set<string>();
    for (const m of meetings) {
      if (m.joinToken) {
        map.set(m.id, m.joinToken);
      } else if (m.seriesId) {
        missingSeriesIds.add(m.seriesId);
      }
    }
    if (missingSeriesIds.size) {
      const anchors = await this.meetingRepo.find({
        where: { id: In([...missingSeriesIds]) },
      });
      const tokenBySeries = new Map(
        anchors
          .filter((a) => a.joinToken)
          .map((a) => [a.id, a.joinToken as string]),
      );
      for (const m of meetings) {
        if (!map.has(m.id) && m.seriesId) {
          const token = tokenBySeries.get(m.seriesId);
          if (token) map.set(m.id, token);
        }
      }
    }
    return map;
  }

  /**
   * Resolve a fixed series (or one-off) join token to the occurrence that
   * should be joined / previewed right now.
   */
  async resolveOccurrenceForJoinToken(
    joinToken: string,
    opts?: { requireJoinable?: boolean },
  ): Promise<{ anchor: Meeting; occurrence: Meeting }> {
    const occurrence = await resolveMeetingFromJoinToken(
      this.meetingRepo,
      joinToken,
      opts,
    );
    const anchor =
      occurrence.joinToken === joinToken
        ? occurrence
        : (await this.meetingRepo.findOne({ where: { joinToken } })) ??
          occurrence;
    return { anchor, occurrence };
  }

  private async assertHost(meeting: Meeting, userId: string): Promise<void> {
    if (await this.hostService.userIsActiveHost(meeting, userId)) {
      return;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host can perform this action',
    });
  }

  private async assertHostOrCoHost(
    meeting: Meeting,
    userId: string,
  ): Promise<void> {
    if (await this.hostService.userCanModerate(meeting, userId)) {
      return;
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host or a co-host can perform this action',
    });
  }

  private async assertHostAccess(
    meeting: Meeting,
    opts: HostAccessOpts,
    hostOnly = false,
  ): Promise<void> {
    if (opts.hostSecret) {
      if (verifyHostSecret(opts.hostSecret, meeting.hostSecretHash)) {
        return;
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Invalid host secret',
      });
    }
    if (opts.taskioIdentityId) {
      const allowed = hostOnly
        ? await this.hostService.taskioIdentityIsActiveHost(
            meeting,
            opts.taskioIdentityId,
          )
        : await this.hostService.taskioIdentityCanModerate(
            meeting,
            opts.taskioIdentityId,
          );
      if (allowed) {
        return;
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    if (opts.userId) {
      if (hostOnly) {
        await this.assertHost(meeting, opts.userId);
      } else {
        await this.assertHostOrCoHost(meeting, opts.userId);
      }
      return;
    }
    if (opts.participantId && opts.sessionSecret) {
      const ok = await this.verifyRefreshSecret(
        meeting.id,
        opts.participantId,
        opts.sessionSecret,
      );
      if (!ok) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid session secret',
        });
      }
      const participant = await this.participantRepo.findOne({
        where: { id: opts.participantId, meetingId: meeting.id },
      });
      if (!participant || participant.leftAt) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Only the meeting host can perform this action',
        });
      }
      const allowed = hostOnly
        ? participant.role === 'host' ||
          (await this.hostService.isActiveHostParticipant(
            meeting.id,
            participant.id,
          ))
        : await this.participantIsModerator(meeting, participant);
      if (allowed) {
        return;
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    throw new RpcException({
      code: 'FORBIDDEN',
      message: 'Only the meeting host can perform this action',
    });
  }

  private async getMeetingForHostAccess(
    meetingId: string,
    opts: HostAccessOpts,
  ): Promise<Meeting> {
    if (
      opts.hostSecret ||
      opts.taskioIdentityId ||
      (opts.participantId && opts.sessionSecret)
    ) {
      const meeting = await this.meetingRepo.findOne({
        where: { id: meetingId },
        relations: ['participants'],
      });
      if (!meeting) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Meeting not found',
        });
      }
      await this.assertHostAccess(meeting, opts);
      return meeting;
    }
    if (!opts.userId || !opts.orgId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    const meeting = await this.getMeetingOrThrow(meetingId, opts.orgId);
    await this.assertHostAccess(meeting, opts);
    return meeting;
  }

  private async getMeetingForActiveHostAccess(
    meetingId: string,
    opts: HostAccessOpts,
  ): Promise<Meeting> {
    if (
      opts.hostSecret ||
      opts.taskioIdentityId ||
      (opts.participantId && opts.sessionSecret)
    ) {
      const meeting = await this.meetingRepo.findOne({
        where: { id: meetingId },
        relations: ['participants'],
      });
      if (!meeting) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Meeting not found',
        });
      }
      await this.assertHostAccess(meeting, opts, true);
      return meeting;
    }
    if (!opts.userId || !opts.orgId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    const meeting = await this.getMeetingOrThrow(meetingId, opts.orgId);
    await this.assertHostAccess(meeting, opts, true);
    return meeting;
  }

  private assertOrg(meeting: Meeting, orgId: string): void {
    if (meeting.organizationId !== orgId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Meeting does not belong to this organization',
      });
    }
  }

  private async getMeetingOrThrow(
    meetingId: string,
    orgId?: string,
  ): Promise<Meeting> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: meetingId },
      relations: ['participants'],
    });
    if (!meeting) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting not found',
      });
    }
    if (orgId) this.assertOrg(meeting, orgId);
    return meeting;
  }

  private maxParticipants(meeting: Meeting): number {
    return meeting.settings?.maxParticipants ?? DEFAULT_MAX_PARTICIPANTS;
  }

  private assertJoinWindow(meeting: Meeting): void {
    if (meeting.status === 'cancelled' || meeting.status === 'ended') {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'This meeting is no longer active',
      });
    }
    const now = Date.now();
    if (meeting.kind === 'instant' || meeting.status === 'live') {
      if (now > meeting.endsAt.getTime()) {
        throw new RpcException({
          code: 'MEETING_ENDED',
          message: 'Meeting has ended',
        });
      }
      return;
    }
    const windowStart =
      meeting.startsAt.getTime() - JOIN_WINDOW_MINUTES_BEFORE * 60_000;
    const windowEnd = meeting.endsAt.getTime();
    if (now < windowStart) {
      throw new RpcException({
        code: 'TOO_EARLY',
        message: `Meeting opens ${JOIN_WINDOW_MINUTES_BEFORE} minutes before start`,
      });
    }
    if (now > windowEnd) {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'Meeting has ended',
      });
    }
  }

  private async assertMeetingNotLocked(
    meeting: Meeting,
    userId?: string | null,
    participant?: MeetingParticipant | null,
  ): Promise<void> {
    if (!meeting.settings?.locked) return;
    if (userId && (await this.hostService.userCanModerate(meeting, userId))) {
      return;
    }
    if (participant) {
      if (participant.role === 'host' || participant.role === 'co_host') {
        return;
      }
      if (
        await this.hostService.isActiveHostParticipant(meeting.id, participant.id)
      ) {
        return;
      }
      if (
        participant.userId &&
        (await this.hostService.userCanModerate(meeting, participant.userId))
      ) {
        return;
      }
    }
    throw new RpcException({
      code: 'MEETING_LOCKED',
      message: 'The host has locked this meeting',
    });
  }

  private async ensureMeetingCode(meeting: Meeting): Promise<string> {
    if (meeting.meetingCode) return meeting.meetingCode;
    meeting.meetingCode = await allocateUniqueMeetingCode(this.meetingRepo);
    await this.meetingRepo.save(meeting);
    return meeting.meetingCode;
  }

  private waitingRoomEnabled(meeting: Meeting): boolean {
    return Boolean(meeting.settings?.waitingRoomEnabled);
  }

  /** Missing/undefined keeps current join-before-host behavior. */
  private joinBeforeHostEnabled(meeting: Meeting): boolean {
    return meeting.settings?.joinBeforeHost !== false;
  }

  private async participantIsModerator(
    meeting: Meeting,
    participant: { id: string; role: string; userId?: string | null },
  ): Promise<boolean> {
    if (participant.role === 'host' || participant.role === 'co_host') {
      return true;
    }
    if (
      await this.hostService.isActiveHostParticipant(meeting.id, participant.id)
    ) {
      return true;
    }
    if (
      participant.userId &&
      (await this.hostService.userCanModerate(meeting, participant.userId))
    ) {
      return true;
    }
    return false;
  }

  private async hostOrCohostPresent(meeting: Meeting): Promise<boolean> {
    const live = await this.sessionService.listParticipants(meeting.id);
    for (const row of live) {
      const participant = await this.participantRepo.findOne({
        where: { id: row.participantId, meetingId: meeting.id },
      });
      if (!participant) continue;
      if (await this.participantIsModerator(meeting, participant)) {
        return true;
      }
    }
    return false;
  }

  private async holdForJoinBeforeHost(
    meeting: Meeting,
    participant: MeetingParticipant,
  ): Promise<Record<string, unknown> | null> {
    if (this.joinBeforeHostEnabled(meeting)) return null;
    if (await this.participantIsModerator(meeting, participant)) return null;
    if (await this.hostOrCohostPresent(meeting)) return null;
    await this.redis.sadd(meetingJoinBeforeHostKey(meeting.id), participant.id);
    await this.redis
      .expireMany([meetingJoinBeforeHostKey(meeting.id)], ROOM_FLAG_TTL_SEC)
      .catch(() => undefined);
    participant.lifecycleStatus = 'waiting';
    await this.participantRepo.save(participant);
    return {
      status: 'waiting_for_host',
      meetingId: meeting.id,
      participantId: participant.id,
      identityType: participant.identityType,
    };
  }

  private async admitJoinBeforeHostWaiters(meeting: Meeting): Promise<void> {
    if (this.joinBeforeHostEnabled(meeting)) return;
    if (!(await this.hostOrCohostPresent(meeting))) return;
    const key = meetingJoinBeforeHostKey(meeting.id);
    const participantIds = await this.redis.smembers(key);
    if (!participantIds.length) return;
    await this.redis.del(key);
    try {
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: MEETING_CONTROL_TYPES.JOIN_BEFORE_HOST_ADMITTED,
        meetingId: meeting.id,
        participantIds,
      });
    } catch {
      /* non-fatal */
    }
  }

  private async assertConcurrentLiveCap(orgId: string, effective: EffectiveMeetPolicy): Promise<void> {
    const cap = effective.maxConcurrentLiveMeetings;
    if (cap == null || cap <= 0) return;
    const liveCount = await this.meetingRepo.count({
      where: { organizationId: orgId, status: 'live' },
    });
    if (liveCount >= cap) {
      throw new RpcException({
        code: 'MEET_POLICY_LOCKED',
        message: 'Organization concurrent live meeting limit reached',
      });
    }
  }

  private previewPolicyFields(
    orgId: string,
    effective: EffectiveMeetPolicy,
    passcodeEnabled: boolean,
  ): Record<string, unknown> {
    return {
      passcodeEnabled,
      guestJoinAllowed: effective.allowPublicGuestJoin.enabled,
      meetEnabled: effective.meetEnabled.enabled,
    };
  }

  private async countInMeeting(meetingId: string): Promise<number> {
    return this.participantRepo
      .createQueryBuilder('p')
      .where('p.meeting_id = :meetingId', { meetingId })
      .andWhere('p.joined_at IS NOT NULL')
      .andWhere('p.left_at IS NULL')
      .getCount();
  }

  private async resolveUserDisplay(
    userId: string | null | undefined,
    orgId: string,
  ): Promise<{ displayName: string; email: string }> {
    if (!userId) {
      return { displayName: 'Host', email: '' };
    }
    const cacheKey = `${USER_DISPLAY_CACHE_PREFIX}${orgId}:${userId}`;
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) {
        return JSON.parse(cached) as { displayName: string; email: string };
      }
    } catch {
      /* cache is best-effort */
    }
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId,
            orgId,
            id: userId,
          })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      const u = res as {
        firstName?: string;
        lastName?: string;
        email?: string;
      };
      const fn = u.firstName?.trim() ?? '';
      const ln = u.lastName?.trim() ?? '';
      const displayName =
        [fn, ln].filter(Boolean).join(' ') ||
        u.email?.split('@')[0] ||
        'User';
      const profile = { displayName, email: u.email ?? '' };
      try {
        await this.redis.set(
          cacheKey,
          JSON.stringify(profile),
          USER_DISPLAY_CACHE_TTL_SEC,
        );
      } catch {
        /* cache is best-effort */
      }
      return profile;
    } catch {
      return { displayName: 'User', email: '' };
    }
  }

  private async resolveOrgName(
    orgId: string,
    userId: string | null | undefined,
  ): Promise<string> {
    if (orgId === PERSONAL_MEET_ORG_ID || this.personalMeetOrgService.isPersonalOrg(orgId)) {
      return 'Taskio Meet';
    }
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_ORG, { userId, orgId })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      return (res as { name?: string })?.name ?? 'Organization';
    } catch {
      return 'Organization';
    }
  }

  private async resolveEventContext(
    meeting: Meeting,
    passcode?: string | null,
    joinTokenOverride?: string,
  ): Promise<MeetingEventContext> {
    const host = await this.resolveUserDisplay(
      meeting.hostUserId,
      meeting.organizationId,
    );
    const orgName = await this.resolveOrgName(
      meeting.organizationId,
      meeting.hostUserId,
    );
    const joinToken =
      joinTokenOverride ?? (await this.getSeriesJoinToken(meeting));
    return {
      joinUrl: this.buildJoinUrl(joinToken),
      passcode: passcode ?? null,
      hostName: host.displayName,
      orgName,
    };
  }

  private emitMeetingEvent(
    event: string,
    meeting: Meeting,
    participant: MeetingParticipant,
    ctx: MeetingEventContext,
    extra?: {
      isLiveNow?: boolean;
      action?: string;
      recurrenceRule?: MeetingRecurrenceRule | null;
      seriesId?: string | null;
      icsRrule?: string | null;
    },
  ): void {
    if (!participant.email) return;
    this.eventClient.emit(event, {
      email: participant.email,
      displayName: participant.displayName ?? participant.email,
      userId: participant.userId,
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      title: meeting.title,
      description: meeting.description,
      startsAt: meeting.startsAt.toISOString(),
      endsAt: meeting.endsAt.toISOString(),
      timezone: meeting.timezone,
      joinUrl: ctx.joinUrl,
      passcode: meeting.passcodeEnabled ? ctx.passcode : null,
      passcodeEnabled: meeting.passcodeEnabled,
      hostName: ctx.hostName,
      orgName: ctx.orgName,
      participantType: participant.participantType,
      isLiveNow: extra?.isLiveNow ?? meeting.status === 'live',
      action: extra?.action,
      seriesId: extra?.seriesId ?? meeting.seriesId,
      recurrence: extra?.recurrenceRule ?? meeting.recurrenceRule,
      icsRrule: extra?.icsRrule ?? null,
    });
  }

  private serializeMeeting(
    meeting: Meeting,
    passcode?: string | null,
    joinToken?: string | null,
  ): Record<string, unknown> {
    const token = joinToken ?? meeting.joinToken;
    const isRecurring = Boolean(meeting.seriesId);
    return {
      id: meeting.id,
      organizationId: meeting.organizationId,
      hostUserId: meeting.hostUserId,
      organizerIdentityId: meeting.organizerIdentityId,
      accessPolicy: meetingAccessPolicy(meeting),
      title: meeting.title,
      description: meeting.description,
      startsAt: meeting.startsAt.toISOString(),
      endsAt: meeting.endsAt.toISOString(),
      timezone: meeting.timezone,
      status: meeting.status,
      livekitRoom: meeting.livekitRoom,
      livekitWsUrl: this.livekit.wsUrl,
      joinToken: token,
      joinUrl: token ? this.buildJoinUrl(token) : null,
      meetingCode: meeting.meetingCode,
      kind: meeting.kind ?? 'scheduled',
      passcode: meeting.passcodeEnabled ? (passcode ?? null) : null,
      passcodeEnabled: meeting.passcodeEnabled,
      reminderEmail15MinBefore: meeting.reminderEmailEnabled,
      settings: meeting.settings,
      linkedTaskIds: meeting.linkedTaskIds ?? [],
      recordingUrl: meeting.recordingUrl ?? null,
      recordingDurationSec: meeting.recordingDurationSec ?? null,
      whiteboardId: meeting.whiteboardId ?? null,
      seriesId: meeting.seriesId,
      occurrenceIndex: meeting.occurrenceIndex,
      isRecurring,
      recurrence: meeting.recurrenceRule,
      createdAt: meeting.createdAt.toISOString(),
      updatedAt: meeting.updatedAt.toISOString(),
      cancelledAt: meeting.cancelledAt?.toISOString() ?? null,
      endedAt: meeting.endedAt?.toISOString() ?? null,
      participants: (meeting.participants ?? []).map((p) =>
        this.serializeParticipant(p),
      ),
    };
  }

  private serializeParticipant(p: MeetingParticipant): Record<string, unknown> {
    return {
      id: p.id,
      participantType: p.participantType,
      userId: p.userId,
      taskioIdentityId: p.taskioIdentityId,
      identityType: p.identityType,
      lifecycleStatus: p.lifecycleStatus,
      avatarUrl: p.avatarUrl,
      externalProvider: p.externalProvider,
      email: p.email,
      displayName: p.displayName,
      role: p.role,
      rsvpStatus: p.rsvpStatus,
      joinSource: p.joinSource,
      invitedBy: p.invitedBy,
      invitedAt: p.invitedAt?.toISOString() ?? null,
      joinedAt: p.joinedAt?.toISOString() ?? null,
      leftAt: p.leftAt?.toISOString() ?? null,
    };
  }

  async create(
    userId: string,
    orgId: string,
    input: CreateMeetingInput,
  ): Promise<Record<string, unknown>> {
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (!(endsAt.getTime() > startsAt.getTime())) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'endsAt must be after startsAt',
      });
    }
    const durationMs = endsAt.getTime() - startsAt.getTime();
    const estimatedHours = Math.max(0, durationMs / 3_600_000);

    const recurrence = input.recurrence
      ? validateRecurrenceRule(input.recurrence, startsAt)
      : null;
    const allStarts = recurrence
      ? generateOccurrenceStarts(startsAt, recurrence)
      : [startsAt];
    const spawnStarts = recurrence
      ? filterStartsWithinSpawnWindow(allStarts)
      : allStarts;

    try {
      const quota = await firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.CHECK_QUOTA, {
            orgId,
            metric: 'collab.meetings.hours',
            delta: estimatedHours * spawnStarts.length,
          })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      if (quota?.allowed === false) {
        throw new RpcException({
          code: quota.code ?? 'FEATURE_LIMIT_REACHED',
          message: 'Meeting hours quota exceeded for your plan',
        });
      }
    } catch (err) {
      if (err instanceof RpcException) throw err;
      // Billing down / timeout must not block meeting create.
    }

    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertMemberMeetEnabled(effective);

    const passcodeEnabled = this.orgMeetPolicyService.resolvePasscodeEnabledForCreate(
      effective,
      input.passcodeEnabled,
      'scheduled',
    );
    const plainPasscode = passcodeEnabled ? generatePasscode() : null;
    const orgId8 = orgId.replace(/-/g, '').slice(0, 8);
    const joinToken = generateJoinToken();
    const meetingCode = await allocateUniqueMeetingCode(this.meetingRepo);
    const settings: MeetingSettings = {
      muteOnEntry: input.settings?.muteOnEntry ?? false,
      maxParticipants:
        input.settings?.maxParticipants ?? DEFAULT_MAX_PARTICIPANTS,
      waitingRoomEnabled: this.orgMeetPolicyService.resolveWaitingRoomForCreate(
        effective,
        input.waitingRoomEnabled,
        'scheduled',
      ),
      locked: false,
      joinBeforeHost: input.settings?.joinBeforeHost ?? true,
      screenSharePolicy: input.settings?.screenSharePolicy ?? 'everyone',
      allowScreenShareTakeover: input.settings?.allowScreenShareTakeover ?? true,
    };
    const linkedTaskIds =
      input.linkedTaskIds?.filter((id) => id && id.trim().length > 0) ?? [];
    const reminderEmailEnabled = input.reminderEmail15MinBefore ?? false;

    const livekitRoom = `rwptms-meeting-${orgId8}-${randomUUID()}`;
    const meeting = await this.meetingRepo.save(
      this.meetingRepo.create({
        organizationId: orgId,
        hostUserId: userId,
        title: input.title.trim(),
        description: input.description?.trim() ?? null,
        startsAt,
        endsAt,
        timezone: input.timezone ?? 'UTC',
        status: 'scheduled',
        kind: 'scheduled',
        livekitRoom,
        joinToken,
        meetingCode,
        passcodeEnabled,
        passcodeHash: plainPasscode ? hashPasscode(plainPasscode) : null,
        reminderEmailEnabled,
        settings,
        linkedTaskIds,
        recordingUrl: input.recordingUrl?.trim() ?? null,
        recordingDurationSec:
          input.recordingDurationSec != null
            ? Math.max(0, Math.floor(input.recordingDurationSec))
            : null,
        recurrenceRule: recurrence,
        seriesId: null,
        occurrenceIndex: recurrence ? 0 : null,
      }),
    );

    if (recurrence) {
      meeting.seriesId = meeting.id;
      await this.meetingRepo.save(meeting);
    }

    const hostProfile = await this.resolveUserDisplay(userId, orgId);
    await this.participantRepo.save(
      this.participantRepo.create({
        meetingId: meeting.id,
        participantType: 'internal',
        userId,
        email: hostProfile.email || null,
        displayName: hostProfile.displayName,
        role: 'host',
        joinSource: 'invited',
        invitedBy: userId,
        invitedAt: new Date(),
      }),
    );

    if (input.participantUserIds?.length || input.externalEmails?.length) {
      await this.addParticipantsInternal(
        meeting.id,
        userId,
        orgId,
        {
          userIds: input.participantUserIds,
          emails: input.externalEmails,
        },
        plainPasscode,
        {
          skipInviteEmail: false,
          icsRrule: recurrence ? buildIcalRrule(recurrence) : null,
        },
      );
    }

    if (recurrence && spawnStarts.length > 1) {
      await this.spawnOccurrenceRows({
        anchor: meeting,
        starts: spawnStarts.slice(1),
        durationMs,
        orgId8,
        copyParticipantsFromMeetingId: meeting.id,
      });
    }

    const full = await this.getMeetingOrThrow(meeting.id, orgId);
    // Attach series recurrence on response even if loading children later.
    if (recurrence) {
      full.recurrenceRule = recurrence;
      full.seriesId = meeting.id;
      full.occurrenceIndex = 0;
    }
    return this.serializeMeeting(full, plainPasscode, joinToken);
  }

  /**
   * Materialize missing upcoming occurrences for a series (used by create + cron).
   * Returns number of newly created rows.
   */
  async ensureSeriesOccurrences(seriesId: string): Promise<number> {
    const anchor = await this.meetingRepo.findOne({ where: { id: seriesId } });
    if (!anchor?.recurrenceRule || anchor.seriesId !== anchor.id) return 0;
    if (anchor.status === 'cancelled') return 0;

    const rule = validateRecurrenceRule(
      anchor.recurrenceRule,
      anchor.startsAt,
    );
    const durationMs = anchor.endsAt.getTime() - anchor.startsAt.getTime();
    const allStarts = generateOccurrenceStarts(anchor.startsAt, rule);
    const spawnStarts = filterStartsWithinSpawnWindow(allStarts);

    const existing = await this.meetingRepo.find({
      where: { seriesId: anchor.id },
      select: ['id', 'startsAt', 'occurrenceIndex'],
    });
    const existingTimes = new Set(
      existing.map((e) => e.startsAt.getTime()),
    );
    const maxIndex = existing.reduce(
      (max, e) => Math.max(max, e.occurrenceIndex ?? 0),
      0,
    );

    const missing = spawnStarts.filter((s) => !existingTimes.has(s.getTime()));
    if (!missing.length) return 0;

    const orgId8 = anchor.organizationId.replace(/-/g, '').slice(0, 8);
    await this.spawnOccurrenceRows({
      anchor,
      starts: missing,
      durationMs,
      orgId8,
      copyParticipantsFromMeetingId: anchor.id,
      startingIndex: maxIndex + 1,
    });
    return missing.length;
  }

  private async spawnOccurrenceRows(input: {
    anchor: Meeting;
    starts: Date[];
    durationMs: number;
    orgId8: string;
    copyParticipantsFromMeetingId: string;
    startingIndex?: number;
  }): Promise<void> {
    const {
      anchor,
      starts,
      durationMs,
      orgId8,
      copyParticipantsFromMeetingId,
      startingIndex,
    } = input;
    if (!starts.length) return;

    const templateParticipants = await this.participantRepo.find({
      where: {
        meetingId: copyParticipantsFromMeetingId,
        joinSource: 'invited',
      },
    });

    let index =
      startingIndex ??
      (await this.meetingRepo.count({ where: { seriesId: anchor.id } }));

    for (const start of starts) {
      const child = await this.meetingRepo.save(
        this.meetingRepo.create({
          organizationId: anchor.organizationId,
          hostUserId: anchor.hostUserId,
          title: anchor.title,
          description: anchor.description,
          startsAt: start,
          endsAt: new Date(start.getTime() + durationMs),
          timezone: anchor.timezone,
          status: 'scheduled',
          livekitRoom: `rwptms-meeting-${orgId8}-${randomUUID()}`,
          joinToken: null,
          passcodeEnabled: anchor.passcodeEnabled,
          passcodeHash: anchor.passcodeHash,
          reminderEmailEnabled: anchor.reminderEmailEnabled,
          reminderEmailSentAt: null,
          settings: { ...anchor.settings },
          linkedTaskIds: [...(anchor.linkedTaskIds ?? [])],
          recurrenceRule: null,
          seriesId: anchor.id,
          occurrenceIndex: index,
        }),
      );
      index += 1;

      if (templateParticipants.length) {
        await this.participantRepo.save(
          templateParticipants.map((p) =>
            this.participantRepo.create({
              meetingId: child.id,
              participantType: p.participantType,
              userId: p.userId,
              email: p.email,
              displayName: p.displayName,
              role: p.role,
              rsvpStatus: 'pending',
              joinSource: 'invited',
              invitedBy: p.invitedBy,
              invitedAt: new Date(),
            }),
          ),
        );
      }
    }
  }

  async list(
    userId: string,
    orgId: string,
    filter?: 'upcoming' | 'past',
  ): Promise<Record<string, unknown>[]> {
    const qb = this.meetingRepo
      .createQueryBuilder('m')
      .innerJoin(
        'meeting_participants',
        'mp',
        'mp.meeting_id = m.id AND mp.user_id = :userId',
        { userId },
      )
      .where('m.organization_id = :orgId', { orgId })
      .orderBy('m.starts_at', filter === 'past' ? 'DESC' : 'ASC');

    const now = new Date();
    if (filter === 'upcoming') {
      qb.andWhere('m.status IN (:...statuses)', {
        statuses: ['scheduled', 'live'],
      }).andWhere('m.ends_at >= :now', { now });
    } else if (filter === 'past') {
      qb.andWhere('(m.status IN (:...ended) OR m.ends_at < :now)', {
        ended: ['ended', 'cancelled'],
        now,
      });
    }

    const meetings = await qb.getMany();
    const tokens = await this.resolveJoinTokens(meetings);
    // Attach recurrence from series anchors for child rows in the list.
    const seriesIds = [
      ...new Set(
        meetings
          .filter((m) => m.seriesId && !m.recurrenceRule)
          .map((m) => m.seriesId as string),
      ),
    ];
    const ruleBySeries = new Map<string, MeetingRecurrenceRule>();
    if (seriesIds.length) {
      const anchors = await this.meetingRepo.find({
        where: { id: In(seriesIds) },
        select: ['id', 'recurrenceRule'],
      });
      for (const a of anchors) {
        if (a.recurrenceRule) ruleBySeries.set(a.id, a.recurrenceRule);
      }
    }
    await Promise.all(meetings.map((m) => this.ensureMeetingCode(m)));
    return meetings.map((m) => {
      if (!m.recurrenceRule && m.seriesId && ruleBySeries.has(m.seriesId)) {
        m.recurrenceRule = ruleBySeries.get(m.seriesId)!;
      }
      return this.serializeMeeting(m, null, tokens.get(m.id) ?? null);
    });
  }

  async getById(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const isParticipant = (meeting.participants ?? []).some(
      (p) => p.userId === userId,
    );
    if (!isParticipant && meeting.hostUserId !== userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You are not a participant of this meeting',
      });
    }
    if (meeting.seriesId && !meeting.recurrenceRule) {
      const anchor = await this.meetingRepo.findOne({
        where: { id: meeting.seriesId },
        select: ['id', 'recurrenceRule', 'joinToken'],
      });
      if (anchor?.recurrenceRule) meeting.recurrenceRule = anchor.recurrenceRule;
    }
    await this.ensureMeetingCode(meeting);
    const token = await this.getSeriesJoinToken(meeting);
    return this.serializeMeeting(meeting, null, token);
  }

  async update(
    meetingId: string,
    userId: string,
    orgId: string,
    input: UpdateMeetingInput,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);

    if (meeting.status === 'ended' || meeting.status === 'cancelled') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Cannot update a ended or cancelled meeting',
      });
    }

    const isSeries = Boolean(meeting.seriesId);
    const scope: MeetingUpdateScope =
      input.scope ?? (isSeries ? 'series' : 'this');

    if (scope === 'series' && isSeries) {
      return this.updateSeries(meeting, userId, orgId, input);
    }

    return this.updateSingleOccurrence(meeting, orgId, input);
  }

  private async updateSingleOccurrence(
    meeting: Meeting,
    orgId: string,
    input: UpdateMeetingInput,
  ): Promise<Record<string, unknown>> {
    let newPasscode: string | null = null;
    const startsAtChanged =
      input.startsAt !== undefined &&
      new Date(input.startsAt).getTime() !== meeting.startsAt.getTime();

    if (input.title !== undefined) meeting.title = input.title.trim();
    if (input.description !== undefined) {
      meeting.description = input.description?.trim() ?? null;
    }
    if (input.startsAt !== undefined) meeting.startsAt = new Date(input.startsAt);
    if (input.endsAt !== undefined) meeting.endsAt = new Date(input.endsAt);
    if (input.timezone !== undefined) meeting.timezone = input.timezone;
    if (input.reminderEmail15MinBefore !== undefined) {
      meeting.reminderEmailEnabled = input.reminderEmail15MinBefore;
    }
    if (input.settings !== undefined) {
      meeting.settings = { ...meeting.settings, ...input.settings };
    }
    if (input.linkedTaskIds !== undefined) {
      meeting.linkedTaskIds = input.linkedTaskIds.filter(
        (id) => typeof id === 'string' && id.trim().length > 0,
      );
    }
    if (input.recordingUrl !== undefined) {
      meeting.recordingUrl = input.recordingUrl?.trim() || null;
    }
    if (input.recordingDurationSec !== undefined) {
      meeting.recordingDurationSec =
        input.recordingDurationSec != null
          ? Math.max(0, Math.floor(input.recordingDurationSec))
          : null;
    }
    if (startsAtChanged) {
      meeting.reminderEmailSentAt = null;
    }

    if (input.passcodeEnabled !== undefined) {
      if (input.passcodeEnabled && !meeting.passcodeEnabled) {
        newPasscode = generatePasscode();
        meeting.passcodeEnabled = true;
        meeting.passcodeHash = hashPasscode(newPasscode);
      } else if (!input.passcodeEnabled) {
        meeting.passcodeEnabled = false;
        meeting.passcodeHash = null;
        newPasscode = null;
      }
    }

    await this.meetingRepo.save(meeting);
    const ctx = await this.resolveEventContext(meeting, newPasscode);
    const invited = await this.participantRepo.find({
      where: { meetingId: meeting.id, joinSource: 'invited' },
    });
    for (const p of invited) {
      if (p.email) {
        this.emitMeetingEvent('meeting.updated', meeting, p, ctx, {
          action: 'updated',
        });
      }
    }

    const full = await this.getMeetingOrThrow(meeting.id, orgId);
    const token = await this.getSeriesJoinToken(full);
    return this.serializeMeeting(full, newPasscode, token);
  }

  private async updateSeries(
    meeting: Meeting,
    userId: string,
    orgId: string,
    input: UpdateMeetingInput,
  ): Promise<Record<string, unknown>> {
    const seriesId = meeting.seriesId!;
    const anchor =
      meeting.id === seriesId
        ? meeting
        : await this.getMeetingOrThrow(seriesId, orgId);
    await this.assertHost(anchor, userId);

    let newPasscode: string | null = null;
    const now = new Date();

    if (input.title !== undefined) anchor.title = input.title.trim();
    if (input.description !== undefined) {
      anchor.description = input.description?.trim() ?? null;
    }
    if (input.timezone !== undefined) anchor.timezone = input.timezone;
    if (input.reminderEmail15MinBefore !== undefined) {
      anchor.reminderEmailEnabled = input.reminderEmail15MinBefore;
    }
    if (input.settings !== undefined) {
      anchor.settings = { ...anchor.settings, ...input.settings };
    }
    if (input.passcodeEnabled !== undefined) {
      if (input.passcodeEnabled && !anchor.passcodeEnabled) {
        newPasscode = generatePasscode();
        anchor.passcodeEnabled = true;
        anchor.passcodeHash = hashPasscode(newPasscode);
      } else if (!input.passcodeEnabled) {
        anchor.passcodeEnabled = false;
        anchor.passcodeHash = null;
        newPasscode = null;
      }
    }

    // Rescheduling the series anchor shifts only the first occurrence time
    // when scope=series and startsAt is provided on the anchor request.
    if (input.startsAt !== undefined && meeting.id === seriesId) {
      const newStart = new Date(input.startsAt);
      const oldDuration = anchor.endsAt.getTime() - anchor.startsAt.getTime();
      anchor.startsAt = newStart;
      anchor.endsAt = input.endsAt
        ? new Date(input.endsAt)
        : new Date(newStart.getTime() + Math.max(oldDuration, 60_000));
      anchor.reminderEmailSentAt = null;
    } else if (input.endsAt !== undefined && meeting.id === seriesId) {
      anchor.endsAt = new Date(input.endsAt);
    }

    await this.meetingRepo.save(anchor);

    const future = await this.meetingRepo.find({
      where: {
        seriesId,
        status: In(['scheduled', 'live']),
      },
    });

    for (const child of future) {
      if (child.id === anchor.id) continue;
      if (child.startsAt < now && child.status !== 'scheduled') continue;
      if (input.title !== undefined) child.title = anchor.title;
      if (input.description !== undefined) {
        child.description = anchor.description;
      }
      if (input.timezone !== undefined) child.timezone = anchor.timezone;
      if (input.reminderEmail15MinBefore !== undefined) {
        child.reminderEmailEnabled = anchor.reminderEmailEnabled;
      }
      if (input.settings !== undefined) {
        child.settings = { ...anchor.settings };
      }
      if (input.passcodeEnabled !== undefined) {
        child.passcodeEnabled = anchor.passcodeEnabled;
        child.passcodeHash = anchor.passcodeHash;
      }
      await this.meetingRepo.save(child);
    }

    const ctx = await this.resolveEventContext(anchor, newPasscode);
    const invited = await this.participantRepo.find({
      where: { meetingId: anchor.id, joinSource: 'invited' },
    });
    const icsRrule = anchor.recurrenceRule
      ? buildIcalRrule(anchor.recurrenceRule)
      : null;
    for (const p of invited) {
      if (p.email) {
        this.emitMeetingEvent('meeting.updated', anchor, p, ctx, {
          action: 'updated',
          recurrenceRule: anchor.recurrenceRule,
          seriesId: anchor.id,
          icsRrule,
        });
      }
    }

    const full = await this.getMeetingOrThrow(meeting.id, orgId);
    if (!full.recurrenceRule && full.seriesId) {
      full.recurrenceRule = anchor.recurrenceRule;
    }
    const token = await this.getSeriesJoinToken(full);
    return this.serializeMeeting(full, newPasscode, token);
  }

  async updateLinks(
    meetingId: string,
    userId: string,
    orgId: string,
    input: {
      linkedTaskIds?: string[];
      recordingUrl?: string | null;
      recordingDurationSec?: number | null;
    },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const isParticipant = (meeting.participants ?? []).some(
      (p) => p.userId === userId,
    );
    if (!isParticipant && meeting.hostUserId !== userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You are not a participant of this meeting',
      });
    }

    if (input.linkedTaskIds !== undefined) {
      meeting.linkedTaskIds = input.linkedTaskIds.filter(
        (id) => typeof id === 'string' && id.trim().length > 0,
      );
    }
    if (input.recordingUrl !== undefined) {
      meeting.recordingUrl = input.recordingUrl?.trim() || null;
    }
    if (input.recordingDurationSec !== undefined) {
      meeting.recordingDurationSec =
        input.recordingDurationSec != null
          ? Math.max(0, Math.floor(input.recordingDurationSec))
          : null;
    }

    await this.meetingRepo.save(meeting);
    const full = await this.getMeetingOrThrow(meetingId, orgId);
    const token = await this.getSeriesJoinToken(full);
    return this.serializeMeeting(full, null, token);
  }

  async cancel(
    meetingId: string,
    userId: string,
    orgId: string,
    scope?: MeetingUpdateScope,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);

    const isSeries = Boolean(meeting.seriesId);
    const resolvedScope: MeetingUpdateScope =
      scope ?? (isSeries ? 'this' : 'this');

    if (resolvedScope === 'series' && isSeries) {
      const seriesId = meeting.seriesId!;
      const rows = await this.meetingRepo.find({
        where: {
          seriesId,
          status: Not(In(['cancelled', 'ended'])),
        },
      });
      const ctx = await this.resolveEventContext(
        rows.find((r) => r.id === seriesId) ?? meeting,
        null,
      );
      const invited = await this.participantRepo.find({
        where: {
          meetingId: seriesId,
          joinSource: 'invited',
        },
      });

      for (const row of rows) {
        row.status = 'cancelled';
        row.cancelledAt = new Date();
        await this.meetingRepo.save(row);
        await deleteLivekitRoom(this.livekit, row.livekitRoom);
      }

      const anchor = rows.find((r) => r.id === seriesId) ?? meeting;
      for (const p of invited) {
        if (p.email) {
          this.emitMeetingEvent('meeting.cancelled', anchor, p, ctx, {
            action: 'cancelled',
            seriesId,
            recurrenceRule: anchor.recurrenceRule,
          });
        }
      }
      return { success: true };
    }

    meeting.status = 'cancelled';
    meeting.cancelledAt = new Date();
    await this.meetingRepo.save(meeting);
    await deleteLivekitRoom(this.livekit, meeting.livekitRoom);

    const ctx = await this.resolveEventContext(meeting, null);
    const invited = await this.participantRepo.find({
      where: { meetingId, joinSource: 'invited' },
    });
    for (const p of invited) {
      if (p.email) {
        this.emitMeetingEvent('meeting.cancelled', meeting, p, ctx, {
          action: 'cancelled',
        });
      }
    }
    return { success: true };
  }

  async addParticipants(
    meetingId: string,
    userId: string,
    orgId: string,
    payload: { userIds?: string[]; emails?: string[] },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);
    if (meeting.status !== 'scheduled' && meeting.status !== 'live') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Cannot add participants to this meeting',
      });
    }

    const seriesId = meeting.seriesId;
    const targetIds =
      seriesId != null
        ? (
            await this.meetingRepo.find({
              where: {
                seriesId,
                status: In(['scheduled', 'live']),
              },
              select: ['id'],
            })
          ).map((m) => m.id)
        : [meetingId];

    const inviteMeetingId = seriesId ?? meetingId;
    const icsRrule = seriesId
      ? await this.loadSeriesIcalRrule(seriesId)
      : meeting.recurrenceRule
        ? buildIcalRrule(meeting.recurrenceRule)
        : null;

    for (const id of targetIds) {
      await this.addParticipantsInternal(
        id,
        userId,
        orgId,
        payload,
        null,
        {
          skipInviteEmail: id !== inviteMeetingId,
          icsRrule: id === inviteMeetingId ? icsRrule : null,
        },
      );
    }

    const full = await this.getMeetingOrThrow(meetingId, orgId);
    const token = await this.getSeriesJoinToken(full);
    return this.serializeMeeting(full, null, token);
  }

  private async loadSeriesIcalRrule(seriesId: string): Promise<string | null> {
    const anchor = await this.meetingRepo.findOne({
      where: { id: seriesId },
      select: ['id', 'recurrenceRule'],
    });
    return anchor?.recurrenceRule
      ? buildIcalRrule(anchor.recurrenceRule)
      : null;
  }

  private async addParticipantsInternal(
    meetingId: string,
    inviterId: string,
    orgId: string,
    payload: { userIds?: string[]; emails?: string[] },
    passcodeForInvite: string | null,
    opts?: { skipInviteEmail?: boolean; icsRrule?: string | null },
  ): Promise<void> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const ctx = await this.resolveEventContext(meeting, passcodeForInvite);
    const now = new Date();
    const skipInviteEmail = opts?.skipInviteEmail ?? false;
    const icsRrule = opts?.icsRrule ?? null;
    let seriesRule = meeting.recurrenceRule;
    if (!seriesRule && meeting.seriesId) {
      const anchor = await this.meetingRepo.findOne({
        where: { id: meeting.seriesId },
        select: ['id', 'recurrenceRule'],
      });
      seriesRule = anchor?.recurrenceRule ?? null;
    }

    for (const uid of payload.userIds ?? []) {
      if (uid === meeting.hostUserId) continue;
      const existing = await this.participantRepo.findOne({
        where: { meetingId, userId: uid },
      });
      if (existing) continue;

      const profile = await this.resolveUserDisplay(uid, orgId);
      if (!profile.email) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Active org member not found for one of the user IDs',
        });
      }

      const row = await this.participantRepo.save(
        this.participantRepo.create({
          meetingId,
          participantType: 'internal',
          userId: uid,
          email: profile.email,
          displayName: profile.displayName,
          role: 'attendee',
          joinSource: 'invited',
          invitedBy: inviterId,
          invitedAt: now,
        }),
      );
      if (!skipInviteEmail) {
        this.emitMeetingEvent('meeting.invited', meeting, row, ctx, {
          recurrenceRule: seriesRule,
          seriesId: meeting.seriesId,
          icsRrule,
        });
      }
    }

    for (const raw of payload.emails ?? []) {
      const email = raw.trim().toLowerCase();
      if (!email || !email.includes('@')) continue;
      const existing = await this.participantRepo.findOne({
        where: { meetingId, email },
      });
      if (existing) continue;

      const row = await this.participantRepo.save(
        this.participantRepo.create({
          meetingId,
          participantType: 'external',
          userId: null,
          email,
          displayName: email.split('@')[0],
          role: 'attendee',
          joinSource: 'invited',
          invitedBy: inviterId,
          invitedAt: now,
        }),
      );
      if (!skipInviteEmail) {
        this.emitMeetingEvent('meeting.invited', meeting, row, ctx, {
          recurrenceRule: seriesRule,
          seriesId: meeting.seriesId,
          icsRrule,
        });
      }
    }
  }

  async removeParticipant(
    meetingId: string,
    userId: string,
    orgId: string,
    participantId: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);
    const p = await this.participantRepo.findOne({
      where: { id: participantId, meetingId },
    });
    if (!p) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found',
      });
    }
    if (p.role === 'host') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot remove the host',
      });
    }
    await this.participantRepo.remove(p);

    // Keep series invite lists aligned for future occurrences.
    if (meeting.seriesId && (p.userId || p.email)) {
      const siblings = await this.meetingRepo.find({
        where: {
          seriesId: meeting.seriesId,
          status: In(['scheduled', 'live']),
          id: Not(meetingId),
        },
        select: ['id'],
      });
      for (const sib of siblings) {
        const where = p.userId
          ? { meetingId: sib.id, userId: p.userId }
          : { meetingId: sib.id, email: p.email! };
        const row = await this.participantRepo.findOne({ where });
        if (row && row.role !== 'host') {
          await this.participantRepo.remove(row);
        }
      }
    }

    return { success: true };
  }

  async regeneratePasscode(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ passcode: string }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.assertHost(meeting, userId);
    const plain = generatePasscode();
    const hash = hashPasscode(plain);
    meeting.passcodeEnabled = true;
    meeting.passcodeHash = hash;
    await this.meetingRepo.save(meeting);

    if (meeting.seriesId) {
      const siblings = await this.meetingRepo.find({
        where: {
          seriesId: meeting.seriesId,
          status: In(['scheduled', 'live']),
          id: Not(meeting.id),
        },
      });
      for (const sib of siblings) {
        sib.passcodeEnabled = true;
        sib.passcodeHash = hash;
        await this.meetingRepo.save(sib);
      }
    }

    return { passcode: plain };
  }

  private async issueLivekitJoin(
    meeting: Meeting,
    identity: string,
    displayName: string,
    opts?: {
      canPublishSources?: string[];
      metadata?: Record<string, unknown>;
      /** When true, skip capacity check (user already counted as in-meeting). */
      skipCapacityCheck?: boolean;
      roomAdmin?: boolean;
    },
  ): Promise<{
    livekitToken: string;
    livekitWsUrl: string;
    tokenExpiresAt: string;
  }> {
    if (!opts?.skipCapacityCheck) {
      await this.reconcileStaleDevices(meeting);
      const [active, dbActive] = await Promise.all([
        this.sessionService.activePeopleCount(meeting.id),
        this.countInMeeting(meeting.id),
      ]);
      const people = Math.max(active, dbActive);
      if (people >= this.maxParticipants(meeting)) {
        throw new RpcException({
          code: 'ROOM_FULL',
          message: 'Meeting has reached maximum participants',
        });
      }
    }

    const participantId =
      typeof opts?.metadata?.participantId === 'string'
        ? opts.metadata.participantId
        : null;
    const assignedBreakoutRoom =
      participantId && this.breakoutService
        ? await this.breakoutService.assignedRoomIfOpen(meeting, participantId)
        : null;
    const roomName = assignedBreakoutRoom ?? meeting.livekitRoom;

    if (assignedBreakoutRoom) {
      await ensureLivekitRoom(
        this.livekit,
        assignedBreakoutRoom,
        this.maxParticipants(meeting),
      );
    } else {
      await this.ensureLivekitRoomForJoin(meeting);
    }

    if (meeting.status === 'scheduled') {
      meeting.status = 'live';
      await this.meetingRepo.save(meeting);
    }

    const ttlSeconds = resolveLivekitTokenTtlSeconds(
      this.config.get<string>('LIVEKIT_TOKEN_TTL'),
    );
    const tokenExpiresAt = livekitTokenExpiresAtIso(ttlSeconds);
    const token = await generateLivekitToken(this.livekit, {
      roomName,
      identity,
      name: displayName,
      ttl: ttlSeconds,
      canPublishSources: opts?.canPublishSources?.length
        ? opts.canPublishSources
        : ['camera'],
      ...(opts?.metadata
        ? { metadata: JSON.stringify(opts.metadata) }
        : {}),
      ...(opts?.roomAdmin ||
      opts?.metadata?.role === 'host' ||
      opts?.metadata?.role === 'co_host'
        ? { roomAdmin: true }
        : {}),
    });

    return {
      livekitToken: token,
      livekitWsUrl: this.livekit.wsUrl,
      tokenExpiresAt,
    };
  }

  private async meetingPublishSources(
    meeting: Meeting,
    participant: { id: string; role: string },
  ): Promise<string[]> {
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const activeHost = await this.hostService.isActiveHostParticipant(
      meeting.id,
      participant.id,
    );
    const role = activeHost ? 'host' : participant.role;
    return computeMeetingPublishSources({
      role,
      allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
      mutedByHost: moderation.mutedByHost.includes(participant.id),
      screenSharePolicy: resolveScreenSharePolicy(meeting.settings),
    });
  }

  private async meetingMediaDefaults(
    meeting: Meeting,
    participant: { id: string; role: string },
    joinMode?: string | null,
  ): Promise<{ microphone: boolean; camera: boolean; speaker: boolean }> {
    const activeHost = await this.hostService.isActiveHostParticipant(
      meeting.id,
      participant.id,
    );
    const role = activeHost ? 'host' : participant.role;
    return computeMeetingMediaDefaults({
      joinMode,
      role,
      muteOnEntry: meeting.settings?.muteOnEntry === true,
    });
  }

  /**
   * CreateRoom only when the meeting is not live, or when LiveKit reports
   * the room missing. Live joins skip CreateRoom on the happy path.
   */
  private async ensureLivekitRoomForJoin(meeting: Meeting): Promise<void> {
    let roomMissing = false;
    const needsRecreation = await this.redis
      .exists(meetingRoomRecreateKey(meeting.id))
      .catch(() => false);
    if (needsRecreation) {
      roomMissing = true;
    } else if (meeting.status === 'live') {
      try {
        roomMissing = !(await livekitRoomExists(
          this.livekit,
          meeting.livekitRoom,
        ));
      } catch (err) {
        this.throwIfLivekitUnavailable(err);
        throw err;
      }
    }
    if (!shouldEnsureLivekitRoom(meeting.status, roomMissing)) {
      return;
    }
    try {
      await ensureLivekitRoom(
        this.livekit,
        meeting.livekitRoom,
        this.maxParticipants(meeting),
      );
      if (needsRecreation) {
        await this.redis.del(meetingRoomRecreateKey(meeting.id)).catch(() => undefined);
      }
    } catch (err) {
      this.throwIfLivekitUnavailable(err);
      throw err;
    }
  }

  /**
   * LiveKit `room_finished` is also emitted on node restart and empty
   * departureTimeout. End the meeting only when a host/system already
   * ended it, or when the schedule has passed and nobody is still seated.
   */
  async handleRoomFinished(meeting: Meeting): Promise<'ended' | 'ignored'> {
    const current =
      (await this.meetingRepo.findOne({ where: { id: meeting.id } })) ?? meeting;
    if (await this.breakoutService?.isOpen(current.id)) {
      await this.redis
        .set(meetingRoomRecreateKey(current.id), '1', ROOM_FLAG_TTL_SEC)
        .catch(() => undefined);
      this.logger.log({
        event: 'room_finished_ignored',
        meetingId: current.id,
        reason: 'breakouts_open',
      });
      return 'ignored';
    }
    const session = await this.sessionService.get(current.id);
    const endedByHost = await this.redis
      .exists(meetingEndedByHostKey(current.id))
      .catch(() => false);
    const explicitlyEnded =
      current.status === 'ended' ||
      current.status === 'cancelled' ||
      Boolean(session?.ended) ||
      endedByHost;

    if (explicitlyEnded) {
      if (current.status === 'live') {
        await this.endAsSystem(current.id);
        this.logger.log({
          event: 'room_finished_ended',
          meetingId: current.id,
          reason: 'explicit_end',
        });
        return 'ended';
      }
      this.logger.log({
        event: 'room_finished_ignored',
        meetingId: current.id,
        reason: 'already_ended',
      });
      return 'ignored';
    }

    const endsAtPassed =
      current.endsAt instanceof Date &&
      current.endsAt.getTime() <= Date.now();
    const hasActiveDevices = Object.keys(session?.devices ?? {}).length > 0;
    if (current.status === 'live' && endsAtPassed && !hasActiveDevices) {
      await this.endAsSystem(current.id);
      this.logger.log({
        event: 'room_finished_ended',
        meetingId: current.id,
        reason: 'schedule_elapsed_empty',
      });
      return 'ended';
    }

    await this.redis
      .set(meetingRoomRecreateKey(current.id), '1', ROOM_FLAG_TTL_SEC)
      .catch(() => undefined);
    this.logger.log({
      event: 'room_finished_ignored',
      meetingId: current.id,
      reason: 'keep_live',
      status: current.status,
    });
    return 'ignored';
  }

  private throwIfLivekitUnavailable(err: unknown): void {
    const code = (err as { code?: string })?.code;
    const msg = err instanceof Error ? err.message : String(err);
    if (
      code === 'SERVICE_UNAVAILABLE' ||
      /LiveKit is unavailable|ECONNREFUSED|fetch failed/i.test(msg)
    ) {
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message:
          'LiveKit media server is not running. Start it with: docker compose up -d livekit',
      });
    }
  }

  private serializeDeviceSession(d: MeetingDeviceSession): Record<string, unknown> {
    const connectedAtMs = new Date(d.connectedAt).getTime();
    return {
      sessionId: d.sessionId,
      participantId: d.participantId,
      userId: d.userId,
      identity: d.identity,
      deviceLabel: d.deviceLabel,
      platform: d.platform,
      role: d.role,
      connectedAt: d.connectedAt,
      lastSeenAt: d.lastSeenAt,
      durationSec: Number.isFinite(connectedAtMs)
        ? Math.max(0, Math.floor((Date.now() - connectedAtMs) / 1000))
        : 0,
      micEnabled: d.micEnabled ?? null,
      cameraEnabled: d.cameraEnabled ?? null,
      speakerEnabled: d.speakerEnabled ?? null,
    };
  }

  async getMyDeviceSessions(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    await this.reconcileStaleDevices(meeting);
    const devices = await this.sessionService.getDevicesForUser(
      meeting.id,
      userId,
      { pruneStale: false },
    );
    const participant = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, userId },
    });
    return {
      alreadyInMeeting: devices.length > 0,
      participantId: participant?.id ?? null,
      devices: devices.map((d) => this.serializeDeviceSession(d)),
    };
  }

  async pingDeviceSession(
    meetingId: string,
    userId: string,
    orgId: string,
    sessionId: string,
    patch?: {
      micEnabled?: boolean;
      cameraEnabled?: boolean;
      speakerEnabled?: boolean;
    },
  ): Promise<Record<string, unknown>> {
    await this.getMeetingOrThrow(meetingId, orgId);
    const device = await this.sessionService.getDeviceBySessionId(
      meetingId,
      sessionId,
    );
    if (!device || device.userId !== userId) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Device session not found',
      });
    }
    const updated = await this.sessionService.touchDeviceSession(
      meetingId,
      sessionId,
      patch,
    );
    return {
      ok: true,
      device: updated ? this.serializeDeviceSession(updated) : null,
    };
  }

  private async displaceUserSessions(input: {
    meeting: Meeting;
    userId: string;
    exceptSessionId: string;
    toDeviceLabel: string;
    toSessionId: string;
  }): Promise<string[]> {
    const { meeting, userId, exceptSessionId, toDeviceLabel, toSessionId } =
      input;
    const removed = await this.sessionService.removeDevicesForUser(
      meeting.id,
      userId,
      exceptSessionId,
    );
    const displacedSessionIds = removed.map((d) => d.sessionId);

    for (const old of removed) {
      try {
        await sendLivekitRoomData(
          this.livekit,
          meeting.livekitRoom,
          {
            type: 'meeting.session.moved',
            reason: 'switched_device',
            meetingId: meeting.id,
            fromSessionId: old.sessionId,
            toSessionId,
            toDeviceLabel,
            userId,
          },
          'meeting.control',
          [old.identity],
        );
      } catch {
        /* non-fatal */
      }
      // Remove secondary identities; a role=primary device is displaced by reconnect.
      if (old.role !== 'primary') {
        await removeLivekitParticipant(
          this.livekit,
          meeting.livekitRoom,
          old.identity,
        );
      }
    }

    // Also kick legacy bare-userId identity if present
    const legacy = userId;
    if (removed.some((d) => d.role === 'primary') === false) {
      // When switching onto primary identity, LiveKit reconnect displaces old primary.
      // Still try remove legacy identity used by older clients.
      await removeLivekitParticipant(this.livekit, meeting.livekitRoom, legacy);
    }

    return displacedSessionIds;
  }

  async joinAuthenticated(
    meetingId: string,
    userId: string,
    orgId: string,
    options?: JoinAuthenticatedOptions | string,
    skipWaitingRoom = false,
  ): Promise<Record<string, unknown>> {
    // Backward compatible: old callers passed passcode as 4th arg string.
    const opts: JoinAuthenticatedOptions =
      typeof options === 'string'
        ? { passcode: options, mode: 'auto' }
        : options ?? { mode: 'auto' };

    const mode: MeetingJoinMode = opts.mode ?? 'auto';
    const joinStarted = Date.now();
    const joinPhaseMs: Record<string, number> = {};
    this.logger.log({
      event: 'join_authenticated_start',
      meetingId,
      userId,
    });

    let phaseStarted = Date.now();
    const [meeting, effective, profile] = await Promise.all([
      this.getMeetingOrThrow(meetingId, orgId),
      this.orgMeetPolicyService.getEffective(orgId),
      this.resolveUserDisplay(userId, orgId),
    ]);
    await this.reconcileStaleDevices(meeting);
    const existingDevices = await this.sessionService.getDevicesForUser(
      meetingId,
      userId,
      { pruneStale: false },
    );
    joinPhaseMs.load_ms = Date.now() - phaseStarted;
    this.orgMeetPolicyService.assertMemberMeetEnabled(effective);
    this.assertJoinWindow(meeting);
    await this.assertMeetingNotLocked(meeting, userId);
    await this.assertJoinIdentityNotBanned(meeting.id, { userId });

    if (meeting.passcodeEnabled) {
      await assertMeetingPasscode({
        redis: this.redis,
        meeting,
        passcode: opts.passcode,
        callerKey: opts.callerKey ?? `user:${userId}`,
        saveMeeting: (row) => this.meetingRepo.save(row),
      });
    }

    if (
      !this.joinBeforeHostEnabled(meeting) &&
      !(await this.hostService.userCanModerate(meeting, userId)) &&
      !(await this.hostOrCohostPresent(meeting))
    ) {
      let held = await this.participantRepo.findOne({
        where: { meetingId, userId },
      });
      if (!held) {
        held = await this.participantRepo.save(
          this.participantRepo.create({
            meetingId,
            participantType: 'internal',
            userId,
            email: profile.email || null,
            displayName: profile.displayName,
            role: 'attendee',
            joinSource: 'link',
            joinedAt: new Date(),
          }),
        );
      }
      const waiting = await this.holdForJoinBeforeHost(meeting, held);
      if (waiting) return waiting;
    }

    if (
      !skipWaitingRoom &&
      this.waitingRoomEnabled(meeting) &&
      !(await this.hostService.userCanModerate(meeting, userId))
    ) {
      const ticketId = randomUUID();
      const { secret: ticketSecret, hash: ticketSecretHash } =
        this.issueTicketSecret();
      await this.sessionService.addWaitingTicket(meeting.id, meeting.organizationId, {
        ticketId,
        status: 'waiting',
        displayName: profile.displayName,
        userId,
        isGuest: false,
        requestedAt: new Date().toISOString(),
        ticketSecretHash,
        joinContext: {
          mode,
          device: opts.device,
          passcode: opts.passcode,
          callerKey: opts.callerKey ?? `user:${userId}`,
        },
      });
      await this.notifyWaitingUpdated(meeting);
      joinPhaseMs.total_ms = Date.now() - joinStarted;
      this.metrics?.observeJoin('authenticated', joinPhaseMs.total_ms);
      logMeetingRtc(this.logger, {
        event: 'join',
        meetingId,
        userId,
        joinType: 'authenticated',
        status: 'waiting',
        join_duration_ms: joinPhaseMs.total_ms,
      });
      return {
        status: 'waiting',
        waitingTicketId: ticketId,
        ticketSecret,
        meetingId: meeting.id,
        joinToken: meeting.joinToken,
        meetingCode: meeting.meetingCode,
        title: meeting.title,
      };
    }

    if (mode === 'auto' && existingDevices.length > 0) {
      throw new RpcException({
        code: 'ALREADY_IN_MEETING',
        message: 'You are already in this meeting on another device',
        devices: existingDevices.map((d) => this.serializeDeviceSession(d)),
      });
    }

    if (mode === 'additional') {
      if (existingDevices.length === 0) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message:
            'No existing device session — join normally or use mode=switch',
        });
      }
      if (existingDevices.length >= MAX_DEVICE_SESSIONS_PER_USER) {
        throw new RpcException({
          code: 'DEVICE_LIMIT',
          message: `Maximum ${MAX_DEVICE_SESSIONS_PER_USER} devices per meeting`,
        });
      }
    }

    phaseStarted = Date.now();
    let participant = await this.participantRepo.findOne({
      where: { meetingId, userId },
    });
    if (!participant) {
      participant = await this.participantRepo.save(
        this.participantRepo.create({
          meetingId,
          participantType: 'internal',
          userId,
          email: profile.email || null,
          displayName: profile.displayName,
          role: 'attendee',
          joinSource: 'link',
          joinedAt: new Date(),
        }),
      );
    } else {
      participant.joinedAt = new Date();
      participant.leftAt = null;
      await this.participantRepo.save(participant);
    }
    await this.assertParticipantNotBanned(meeting.id, participant);
    joinPhaseMs.participant_ms = Date.now() - phaseStarted;

    const sessionId = randomUUID();
    const platform: MeetingDevicePlatform = opts.device?.platform ?? 'unknown';
    const deviceLabel =
      opts.device?.label?.trim() ||
      (platform === 'ios'
        ? 'iPhone'
        : platform === 'android'
          ? 'Android'
          : platform === 'desktop'
            ? 'Desktop'
            : 'This device');

    const joinMode: 'switch' | 'additional' | 'first' =
      mode === 'additional'
        ? 'additional'
        : mode === 'switch'
          ? 'switch'
          : 'first';

    const identity =
      joinMode === 'additional'
        ? additionalLivekitIdentity(userId, sessionId)
        : primaryLivekitIdentity(userId);

    const role = joinMode === 'additional' ? 'secondary' : 'primary';
    const nowIso = new Date().toISOString();

    let displacedSessionIds: string[] = [];
    phaseStarted = Date.now();
    if (joinMode === 'switch' && existingDevices.length > 0) {
      // Register new session first, then displace others
      await this.sessionService.upsertDeviceSession(
        meeting.id,
        meeting.organizationId,
        {
          sessionId,
          participantId: participant.id,
          userId,
          identity,
          deviceLabel,
          platform,
          role: 'primary',
          connectedAt: nowIso,
          lastSeenAt: nowIso,
        },
      );
      displacedSessionIds = await this.displaceUserSessions({
        meeting,
        userId,
        exceptSessionId: sessionId,
        toDeviceLabel: deviceLabel,
        toSessionId: sessionId,
      });
    } else if (joinMode === 'additional') {
      await this.sessionService.upsertDeviceSession(
        meeting.id,
        meeting.organizationId,
        {
          sessionId,
          participantId: participant.id,
          userId,
          identity,
          deviceLabel,
          platform,
          role: 'secondary',
          connectedAt: nowIso,
          lastSeenAt: nowIso,
          micEnabled: false,
          cameraEnabled: false,
          speakerEnabled: false,
        },
      );
    } else {
      await this.sessionService.upsertDeviceSession(
        meeting.id,
        meeting.organizationId,
        {
          sessionId,
          participantId: participant.id,
          userId,
          identity,
          deviceLabel,
          platform,
          role: 'primary',
          connectedAt: nowIso,
          lastSeenAt: nowIso,
        },
      );
    }
    joinPhaseMs.device_upsert_ms = Date.now() - phaseStarted;

    phaseStarted = Date.now();
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const alreadyIn =
      existingDevices.length > 0 || joinMode === 'additional' || joinMode === 'switch';
    const lk = await this.issueLivekitJoin(
      meeting,
      identity,
      profile.displayName,
      {
        canPublishSources: await this.meetingPublishSources(meeting, participant),
        skipCapacityCheck: alreadyIn && existingDevices.length > 0,
        roomAdmin: participant.role === 'host' || participant.role === 'co_host',
        metadata: {
          participantId: participant.id,
          sessionId,
          userId,
          deviceLabel,
          joinMode,
          role: participant.role,
          deviceRole: role,
        },
      },
    );
    joinPhaseMs.livekit_ms = Date.now() - phaseStarted;

    phaseStarted = Date.now();
    await this.sessionService.addParticipant(
      meeting.id,
      meeting.organizationId,
      {
        participantId: participant.id,
        userId,
        displayName: profile.displayName,
        identity,
        joinedAt: nowIso,
      },
    );
    await this.hostService.onParticipantJoined(meeting.id, participant.id);
    await this.admitJoinBeforeHostWaiters(meeting);

    const devices = await this.sessionService.getDevicesForUser(
      meeting.id,
      userId,
      { pruneStale: false },
    );

    const mediaDefaults = await this.meetingMediaDefaults(
      meeting,
      participant,
      joinMode,
    );

    const sessionSecret = await this.issueRefreshSecret(
      meeting.id,
      participant.id,
    );
    const result = {
      ...lk,
      meetingId: meeting.id,
      meeting: this.serializeMeeting(meeting),
      participantId: participant.id,
      sessionId,
      sessionSecret,
      joinMode: joinMode === 'first' ? 'switch' : joinMode,
      mediaDefaults,
      devices: devices.map((d) => this.serializeDeviceSession(d)),
      displacedSessionIds,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
      handsRaised:
        (await this.sessionService.get(meeting.id))?.handsRaised ?? {},
    };
    joinPhaseMs.session_ms = Date.now() - phaseStarted;
    joinPhaseMs.total_ms = Date.now() - joinStarted;
    this.metrics?.observeJoin('authenticated', joinPhaseMs.total_ms);
    logMeetingRtc(this.logger, {
      event: 'join',
      meetingId,
      participantId: participant.id,
      identity,
      userId,
      joinType: 'authenticated',
      join_phase_ms: joinPhaseMs,
      join_duration_ms: joinPhaseMs.total_ms,
    });
    return result;
  }

  async leave(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const devices = await this.sessionService.getDevicesForUser(
      meetingId,
      userId,
    );
    for (const d of devices) {
      await removeLivekitParticipant(
        this.livekit,
        meeting.livekitRoom,
        d.identity,
      );
    }
    await this.sessionService.removeDevicesForUser(meetingId, userId);
    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where('meeting_id = :meetingId AND user_id = :userId AND left_at IS NULL', {
        meetingId,
        userId,
      })
      .execute();
    await this.sessionService.removeParticipant(meetingId, userId);
    logMeetingRtc(this.logger, {
      event: 'leave',
      meetingId,
      userId,
      identity: devices[0]?.identity ?? null,
      participantId: devices[0]?.participantId ?? null,
    });
    return { success: true };
  }

  async recordTelemetry(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string;
    taskioIdentityId?: string;
    participantId?: string;
    sessionSecret?: string;
    hostSecret?: string;
    ttfmMs?: number;
    reconnects?: number;
  }): Promise<{ accepted: boolean }> {
    const meeting = await this.resolveMeetingForRefresh(input);
    const participant = await this.resolveTelemetryParticipant(meeting, input);
    await this.assertParticipantNotBanned(meeting.id, participant);
    const ttfmMs = Number(input.ttfmMs);
    const reconnects = Number(input.reconnects ?? 0);
    if (Number.isFinite(ttfmMs) && ttfmMs >= 0) {
      this.metrics?.observeTimeToFirstMedia(ttfmMs);
    }
    if (Number.isFinite(reconnects) && reconnects > 0) {
      this.metrics?.incReconnects(reconnects);
    }
    logMeetingRtc(this.logger, {
      event: 'telemetry',
      meetingId: meeting.id,
      participantId: participant.id,
      identity: participant.userId ? `u:${participant.userId}` : null,
      ttfmMs: Number.isFinite(ttfmMs) ? ttfmMs : null,
      reconnects: Number.isFinite(reconnects) ? reconnects : 0,
    });
    return { accepted: true };
  }

  async leaveDeviceSession(
    meetingId: string,
    userId: string,
    orgId: string,
    sessionId: string,
  ): Promise<{ success: boolean; leftMeeting: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const device = await this.sessionService.getDeviceBySessionId(
      meetingId,
      sessionId,
    );
    if (!device || device.userId !== userId) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Device session not found',
      });
    }

    await removeLivekitParticipant(
      this.livekit,
      meeting.livekitRoom,
      device.identity,
    );
    const { remainingForUser } = await this.sessionService.removeDeviceSession(
      meetingId,
      sessionId,
    );

    if (remainingForUser === 0) {
      await this.participantRepo
        .createQueryBuilder()
        .update()
        .set({ leftAt: new Date() })
        .where(
          'meeting_id = :meetingId AND user_id = :userId AND left_at IS NULL',
          { meetingId, userId },
        )
        .execute();
      await this.sessionService.removeParticipant(meetingId, userId);
      logMeetingRtc(this.logger, {
        event: 'leave',
        meetingId,
        userId,
        participantId: device.participantId,
        identity: device.identity,
      });
      return { success: true, leftMeeting: true };
    }

    // Promote another session to primary if needed
    const remaining = await this.sessionService.getDevicesForUser(
      meetingId,
      userId,
      { pruneStale: false },
    );
    if (remaining.length && !remaining.some((d) => d.role === 'primary')) {
      await this.promoteDeviceToPrimary(meeting, userId, remaining[0]);
    }

    return { success: true, leftMeeting: false };
  }

  /**
   * Reconcile Redis device presence with LiveKit.
   * Stale devices stay if their identity is still in the room.
   */
  async reconcileStaleDevices(meeting: Meeting): Promise<void> {
    if (!meeting?.id || !meeting.livekitRoom) return;
    let liveIdentities: Set<string>;
    try {
      const live = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
      liveIdentities = new Set(
        live
          .map((row) => String(row.identity ?? '').trim())
          .filter(Boolean),
      );
    } catch (err) {
      this.logger.warn(
        `listLivekitParticipants failed for ${meeting.id}: ${(err as Error).message}`,
      );
      return;
    }

    const pruned = await this.sessionService.pruneStaleDevices(
      meeting.id,
      liveIdentities,
    );
    if (!pruned.length) return;

    const affectedUsers = [...new Set(pruned.map((d) => d.userId))];
    for (const userId of affectedUsers) {
      const remaining = await this.sessionService.getDevicesForUser(
        meeting.id,
        userId,
        { pruneStale: false },
      );
      if (remaining.length === 0) {
        const device = pruned.find((d) => d.userId === userId);
        await this.finalizePrunedPerson(meeting.id, userId, device);
        continue;
      }
      if (!remaining.some((d) => d.role === 'primary')) {
        await this.promoteDeviceToPrimary(meeting, userId, remaining[0]);
      } else {
        const primary = remaining.find((d) => d.role === 'primary');
        if (primary) {
          await this.syncRosterIdentityToDevice(meeting.id, userId, primary);
        }
      }
    }
  }

  private async promoteDeviceToPrimary(
    meeting: Meeting,
    userId: string,
    device: MeetingDeviceSession,
  ): Promise<void> {
    const next: MeetingDeviceSession = {
      ...device,
      role: 'primary',
      lastSeenAt: new Date().toISOString(),
    };
    await this.sessionService.upsertDeviceSession(
      meeting.id,
      meeting.organizationId,
      next,
    );
    await this.syncRosterIdentityToDevice(meeting.id, userId, next);
  }

  private async syncRosterIdentityToDevice(
    meetingId: string,
    userId: string,
    device: MeetingDeviceSession,
  ): Promise<void> {
    const roster = await this.sessionService.listParticipants(meetingId);
    const entry = roster.find(
      (p) =>
        p.userId === userId ||
        p.participantId === device.participantId,
    );
    if (!entry || entry.identity === device.identity) return;
    const session = await this.sessionService.get(meetingId);
    if (!session) return;
    await this.sessionService.addParticipant(meetingId, session.organizationId, {
      ...entry,
      identity: device.identity,
    });
  }

  private async finalizePrunedPerson(
    meetingId: string,
    userId: string,
    device?: MeetingDeviceSession,
  ): Promise<void> {
    const row = device
      ? await this.resolveParticipantForDevice(meetingId, device)
      : isUuid(userId)
        ? await this.participantRepo.findOne({ where: { meetingId, userId } })
        : null;
    if (row) {
      await this.markParticipantLeftById(meetingId, row.id);
      await this.sessionService.removeParticipant(meetingId, row.id);
      if (await this.participantIsHost(meetingId, row)) {
        await this.handleHostLeft(meetingId, row.id);
      }
      return;
    }
    if (isUuid(userId)) {
      await this.markParticipantLeftByUserId(meetingId, userId);
      await this.sessionService.removeParticipant(meetingId, userId);
      return;
    }
    if (device) {
      await this.sessionService.removeParticipant(
        meetingId,
        device.participantId || device.userId,
      );
    }
  }

  /**
   * LiveKit webhook: a single device identity left.
   * Returns whether the person fully left the meeting.
   */
  async onLivekitParticipantJoined(
    meetingId: string,
    identity: string,
    participantSid?: string,
    metadata?: string,
  ): Promise<void> {
    await this.hostService.onIdentityJoined(meetingId, identity);
    if (!participantSid) return;
    let sessionId: string | undefined;
    if (metadata) {
      try {
        const parsed = JSON.parse(metadata) as { sessionId?: string };
        if (parsed?.sessionId) sessionId = parsed.sessionId;
      } catch {
        /* metadata is optional */
      }
    }
    if (sessionId) {
      const device = await this.sessionService.getDeviceBySessionId(
        meetingId,
        sessionId,
      );
      if (device && device.identity === identity) {
        await this.sessionService.bindDeviceLivekitSid(
          meetingId,
          sessionId,
          participantSid,
        );
      }
      return;
    }
    const device = await this.sessionService.getDeviceByIdentity(
      meetingId,
      identity,
    );
    if (device) {
      if (device.livekitSid && device.livekitSid !== participantSid) {
        // Late join for a displaced connection must not rebind the current session.
        return;
      }
      await this.sessionService.bindDeviceLivekitSid(
        meetingId,
        device.sessionId,
        participantSid,
      );
    }
  }

  async onLivekitIdentityLeft(
    meetingId: string,
    identity: string,
    participantSid?: string,
    opts?: { force?: boolean },
  ): Promise<{ personLeft: boolean }> {
    if (
      !opts?.force &&
      (await this.breakoutService?.shouldSuppressMainLeave(meetingId, identity))
    ) {
      return { personLeft: false };
    }
    const parsed = parseLivekitIdentity(identity);

    if (
      parsed.kind === 'guest' ||
      parsed.kind === 'meet_host' ||
      parsed.kind === 'meet_user'
    ) {
      const participantId = parsed.participantId ?? '';
      if (!isUuid(participantId)) {
        return { personLeft: false };
      }
      const row = await this.findParticipantById(meetingId, participantId);
      await this.markParticipantLeftById(meetingId, participantId);
      await this.sessionService.removeParticipant(meetingId, participantId);
      if (row && (await this.participantIsHost(meetingId, row))) {
        await this.handleHostLeft(meetingId, row.id);
      }
      return { personLeft: true };
    }

    const device = await this.sessionService.getDeviceByIdentity(
      meetingId,
      identity,
    );
    if (device) {
      if (participantSid && device.livekitSid && device.livekitSid !== participantSid) {
        // Displaced switch connection whose sid no longer matches the current session.
        return { personLeft: false };
      }
      const { remainingForUser } = await this.sessionService.removeDeviceSession(
        meetingId,
        device.sessionId,
      );
      if (remainingForUser === 0) {
        const row = await this.resolveParticipantForDevice(meetingId, device);
        if (row) {
          await this.markParticipantLeftById(meetingId, row.id);
          await this.sessionService.removeParticipant(meetingId, row.id);
          if (await this.participantIsHost(meetingId, row)) {
            await this.handleHostLeft(meetingId, row.id);
          }
        } else if (isUuid(device.userId)) {
          await this.markParticipantLeftByUserId(meetingId, device.userId);
          await this.sessionService.removeParticipant(meetingId, device.userId);
        } else {
          await this.sessionService.removeParticipant(
            meetingId,
            device.participantId || device.userId,
          );
        }
        return { personLeft: true };
      }
      return { personLeft: false };
    }

    // Legacy identity = bare userId or primary u:{userId} with no device row
    const userId = parsed.userId || userIdFromLivekitIdentity(identity) || '';
    if (userId) {
      const devices = await this.sessionService.getDevicesForUser(
        meetingId,
        userId,
        { pruneStale: false },
      );
      if (devices.length > 0) {
        // Primary reconnect/displace — ignore if other devices still listed;
        // prune matching primary identities only.
        const primary =
          devices.find((d) => d.role === 'primary') ??
          devices.find((d) => d.identity === identity);
        if (primary && primary.identity === identity && devices.length > 1) {
          await this.sessionService.removeDeviceSession(
            meetingId,
            primary.sessionId,
          );
          return { personLeft: false };
        }
      }
    }

    if (!isUuid(userId)) {
      return { personLeft: false };
    }

    const row = await this.participantRepo.findOne({
      where: { meetingId, userId },
    });
    await this.markParticipantLeftByUserId(meetingId, userId);
    await this.sessionService.removeParticipant(meetingId, userId);
    await this.sessionService.removeDevicesForUser(meetingId, userId);
    if (row && (await this.participantIsHost(meetingId, row))) {
      await this.handleHostLeft(meetingId, row.id);
    }
    return { personLeft: true };
  }

  private async findParticipantById(
    meetingId: string,
    participantId: string,
  ): Promise<MeetingParticipant | null> {
    if (!isUuid(participantId)) return null;
    return this.participantRepo.findOne({
      where: { id: participantId, meetingId },
    });
  }

  private async resolveParticipantForDevice(
    meetingId: string,
    device: MeetingDeviceSession,
  ): Promise<MeetingParticipant | null> {
    const byId = await this.findParticipantById(meetingId, device.participantId);
    if (byId) return byId;
    if (!isUuid(device.userId)) return null;
    return this.participantRepo.findOne({
      where: { meetingId, userId: device.userId },
    });
  }

  private async markParticipantLeftById(
    meetingId: string,
    participantId: string,
  ): Promise<void> {
    if (!isUuid(participantId)) return;
    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where('meeting_id = :mid AND id = :pid AND left_at IS NULL', {
        mid: meetingId,
        pid: participantId,
      })
      .execute();
  }

  private async markParticipantLeftByUserId(
    meetingId: string,
    userId: string,
  ): Promise<void> {
    if (!isUuid(userId)) return;
    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where(
        'meeting_id = :mid AND user_id = :uid AND left_at IS NULL',
        { mid: meetingId, uid: userId },
      )
      .execute();
  }

  private async participantIsHost(
    meetingId: string,
    row: MeetingParticipant,
  ): Promise<boolean> {
    if (row.role === 'host') return true;
    if (!isUuid(meetingId)) return false;
    return this.hostService.isActiveHostParticipant(meetingId, row.id);
  }

  /**
   * Host-left entry point. Starts the 15s grace window; successor transfer
   * happens in MeetingHostService if the host does not reconnect.
   */
  async handleHostLeft(
    meetingId: string,
    participantId: string,
  ): Promise<void> {
    await this.hostService.handleHostLeft(meetingId, participantId);
  }

  async end(
    meetingId: string,
    userId: string | undefined,
    orgId: string | undefined,
    hostSecret?: string,
    taskioIdentityId?: string,
    participantId?: string,
    sessionSecret?: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForActiveHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
      participantId,
      sessionSecret,
    });
    const actor =
      userId ??
      meeting.hostUserId ??
      '00000000-0000-4000-a000-0000000000aa';
    return this.finalizeEnd(meeting, actor);
  }

  /** System/webhook-triggered end (no host check). */
  async endAsSystem(meetingId: string): Promise<{ success: boolean }> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting || meeting.status !== 'live') {
      return { success: false };
    }
    return this.finalizeEnd(
      meeting,
      meeting.hostUserId ?? '00000000-0000-4000-a000-0000000000aa',
    );
  }

  private async finalizeEnd(
    meeting: Meeting,
    actorUserId: string,
  ): Promise<{ success: boolean }> {
    await this.redis
      .set(meetingEndedByHostKey(meeting.id), '1', ROOM_FLAG_TTL_SEC)
      .catch(() => undefined);
    await this.redis.del(meetingRoomRecreateKey(meeting.id)).catch(() => undefined);
    await this.redis.del(`meeting:presenter:${meeting.id}`).catch(() => undefined);
    if (this.breakoutService) {
      await this.breakoutService.closeForMeetingEnd(meeting).catch((err) => {
        this.logger.warn(
          `Breakout cleanup failed for ${meeting.id}: ${(err as Error).message}`,
        );
      });
    }
    await this.hostService.cancelGraceForMeeting(meeting.id);
    await this.meetingRecordingService.stopActiveForMeeting(
      meeting.id,
      meeting.organizationId,
      actorUserId,
    );
    meeting.status = 'ended';
    meeting.endedAt = new Date();
    await this.meetingRepo.save(meeting);
    try {
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: MEETING_CONTROL_TYPES.ENDED,
        meetingId: meeting.id,
        endedAt: meeting.endedAt.toISOString(),
        endedBy: actorUserId,
      });
    } catch {
      /* room may already be gone */
    }
    await deleteLivekitRoom(this.livekit, meeting.livekitRoom);
    await this.redis.del(meetingJoinBeforeHostKey(meeting.id)).catch(() => undefined);
    await this.redis.del(`meeting:ctrl-seq:${meeting.id}`).catch(() => undefined);
    await this.redis.del(`meeting:host:${meeting.id}`).catch(() => undefined);

    const durationHours = Math.max(
      0,
      (meeting.endedAt.getTime() - meeting.startsAt.getTime()) / 3_600_000,
    );
    if (durationHours > 0) {
      firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.RECORD_USAGE, {
            orgId: meeting.organizationId,
            metric: 'collab.meetings.hours',
            delta: durationHours,
          })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      ).catch(() => undefined);
    }

    const session = await this.sessionService.markEnded(meeting.id);
    await this.attachmentService.onMeetingEnded(meeting.id).catch(() => undefined);
    if (this.transcriptionService) {
      await this.transcriptionService.onMeetingEnded(meeting).catch((err) => {
        this.logger.warn(
          `MoM enqueue failed for ${meeting.id}: ${(err as Error).message}`,
        );
      });
    }

    this.eventClient.emit('meeting.ended', {
      meetingId: meeting.id,
      orgId: meeting.organizationId,
      title: meeting.title,
      hostUserId: actorUserId,
      endedAt: meeting.endedAt.toISOString(),
      startsAt: meeting.startsAt.toISOString(),
      hasLiveDoc: session?.hasLiveDoc ?? false,
      hasChat: (session?.chat.length ?? 0) > 0,
      hasWhiteboard: session?.hasWhiteboard ?? Boolean(meeting.whiteboardId),
      exportAvailableUntil: session?.purgeAt ?? null,
    });

    return { success: true };
  }

  async getPublicPreview(joinToken: string): Promise<Record<string, unknown>> {
    const { anchor, occurrence } =
      await this.resolveOccurrenceForJoinToken(joinToken);
    await this.ensureMeetingCode(occurrence);
    let hostName = (await this.resolveUserDisplay(
      occurrence.hostUserId,
      occurrence.organizationId,
    )).displayName;
    if (!occurrence.hostUserId) {
      const hostParticipant = await this.participantRepo.findOne({
        where: { meetingId: occurrence.id, role: 'host' },
      });
      if (hostParticipant?.displayName) {
        hostName = hostParticipant.displayName;
      }
    }
    const effective = await this.orgMeetPolicyService.getEffective(
      occurrence.organizationId,
    );
    const passcodeEnabled =
      occurrence.passcodeEnabled ||
      !effective.allowOpenLinksWithoutPasscode.enabled;
    return {
      title: occurrence.title,
      hostName,
      startsAt: occurrence.startsAt.toISOString(),
      endsAt: occurrence.endsAt.toISOString(),
      timezone: occurrence.timezone,
      status: occurrence.status,
      meetingCode: occurrence.meetingCode,
      kind: occurrence.kind ?? 'scheduled',
      ...this.previewPolicyFields(
        occurrence.organizationId,
        effective,
        passcodeEnabled,
      ),
      isRecurring: Boolean(anchor.recurrenceRule || anchor.seriesId),
      seriesId: anchor.seriesId,
      meetingId: occurrence.id,
      recurrence: anchor.recurrenceRule,
      accessPolicy: meetingAccessPolicy(occurrence),
    };
  }

  async joinWithIdentityContext(
    joinToken: string,
    ctx: JoinIdentityContext,
    input: {
      passcode?: string;
      displayName?: string;
      email?: string;
      callerKey?: string;
      guestDeviceToken?: string;
    } = {},
    skipWaitingRoom = false,
  ): Promise<Record<string, unknown>> {
    const { occurrence: meeting } = await this.resolveOccurrenceForJoinToken(
      joinToken,
      { requireJoinable: true },
    );
    const effective = await this.orgMeetPolicyService.getEffective(
      meeting.organizationId,
    );
    if (ctx.kind === 'guest') {
      this.orgMeetPolicyService.assertGuestJoinAllowed(effective);
    }
    this.assertJoinWindow(meeting);

    const passcodeRequired =
      meeting.passcodeEnabled ||
      !effective.allowOpenLinksWithoutPasscode.enabled;
    if (passcodeRequired) {
      await assertMeetingPasscode({
        redis: this.redis,
        meeting,
        passcode: input.passcode,
        callerKey:
          input.callerKey ??
          (ctx.kind === 'taskio_user'
            ? `identity:${ctx.identity.id}`
            : ctx.kind === 'external'
              ? `external:${ctx.provider}:${ctx.providerSubject}`
              : 'guest:anonymous'),
        saveMeeting: (row) => this.meetingRepo.save(row),
      });
    }

    let joinCtx = ctx;
    if (ctx.kind === 'guest') {
      joinCtx = {
        kind: 'guest',
        displayName: input.displayName?.trim() || ctx.displayName || 'Guest',
        email: input.email?.trim().toLowerCase() || ctx.email,
      };
    }

    const guestDevice =
      joinCtx.kind === 'guest'
        ? resolveGuestDevice(input.guestDeviceToken)
        : null;
    await this.assertJoinIdentityNotBanned(meeting.id, {
      taskioIdentityId: joinCtx.kind === 'taskio_user' ? joinCtx.identity.id : null,
      userId:
        joinCtx.kind === 'taskio_user' ? joinCtx.identity.workspaceUserId : null,
      email:
        joinCtx.kind === 'guest' || joinCtx.kind === 'external'
          ? joinCtx.email
          : joinCtx.kind === 'taskio_user'
            ? joinCtx.identity.email
            : null,
      externalProvider: joinCtx.kind === 'external' ? joinCtx.provider : null,
      externalSubjectId:
        joinCtx.kind === 'external' ? joinCtx.providerSubject : null,
      guestDeviceHash: guestDevice?.hash ?? null,
    });

    const participant = await this.meetingIdentityService.findOrCreateParticipant(
      meeting,
      joinCtx,
      guestDevice?.hash ?? null,
    );
    if (guestDevice && participant.identityType === 'GUEST') {
      participant.guestDeviceHash = guestDevice.hash;
      await this.participantRepo.save(participant);
    }
    await this.assertParticipantNotBanned(meeting.id, participant);
    await this.assertMeetingNotLocked(meeting, participant.userId, participant);

    const heldForHost = await this.holdForJoinBeforeHost(meeting, participant);
    if (heldForHost) return heldForHost;

    const useWaiting =
      !skipWaitingRoom &&
      this.meetingIdentityService.shouldUseWaitingRoom(meeting, participant);

    if (useWaiting) {
      const ticketId = randomUUID();
      const displayName = participant.displayName || 'Guest';
      const { secret: ticketSecret, hash: ticketSecretHash } =
        this.issueTicketSecret();
      await this.sessionService.addWaitingTicket(meeting.id, meeting.organizationId, {
        ticketId,
        status: 'waiting',
        displayName,
        email: participant.email,
        participantId: participant.id,
        taskioIdentityId: participant.taskioIdentityId,
        isGuest: participant.identityType === 'GUEST',
        requestedAt: new Date().toISOString(),
        ticketSecretHash,
        joinContext: {
          identityContext: joinCtx,
          passcode: input.passcode,
          callerKey: input.callerKey,
          guestDeviceHash: guestDevice?.hash ?? null,
          guestDeviceToken: guestDevice?.token ?? null,
        },
      });
      participant.lifecycleStatus = 'waiting';
      await this.participantRepo.save(participant);
      await this.notifyWaitingUpdated(meeting);
      return {
        status: 'waiting',
        waitingTicketId: ticketId,
        ticketSecret,
        meetingId: meeting.id,
        participantId: participant.id,
        identityType: participant.identityType,
        joinToken: meeting.joinToken,
        meetingCode: meeting.meetingCode,
        title: meeting.title,
        ...(guestDevice ? { guestDeviceToken: guestDevice.token } : {}),
      };
    }

    participant.lifecycleStatus = 'joined';
    participant.joinedAt = new Date();
    participant.leftAt = null;
    await this.participantRepo.save(participant);

    const joined = await this.joinLivekitForParticipant(meeting, participant, {
      skipWaitingRoom: true,
    });
    return guestDevice
      ? { ...joined, guestDeviceToken: guestDevice.token }
      : joined;
  }

  async joinLivekitForParticipant(
    meeting: Meeting,
    participant: MeetingParticipant,
    _opts?: { skipWaitingRoom?: boolean },
  ): Promise<Record<string, unknown>> {
    const joinStarted = Date.now();
    await this.assertParticipantNotBanned(meeting.id, participant);
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const prefix =
      participant.identityType === 'GUEST'
        ? 'guest'
        : participant.role === 'host'
          ? 'host'
          : 'user';
    const lkIdentity = `${prefix}-${participant.id}`;
    const displayName = participant.displayName || 'Participant';
    const lk = await this.issueLivekitJoin(
      meeting,
      lkIdentity,
      displayName,
      {
        metadata: {
          role: participant.role,
          participantId: participant.id,
          identityType: participant.identityType,
        },
        canPublishSources: await this.meetingPublishSources(meeting, participant),
        roomAdmin:
          participant.role === 'host' || participant.role === 'co_host',
      },
    );
    await this.sessionService.addParticipant(
      meeting.id,
      meeting.organizationId,
      {
        participantId: participant.id,
        userId: participant.userId,
        displayName,
        identity: lkIdentity,
        joinedAt: new Date().toISOString(),
      },
    );
    await this.hostService.onParticipantJoined(meeting.id, participant.id);
    await this.admitJoinBeforeHostWaiters(meeting);
    const sessionSecret = await this.issueRefreshSecret(
      meeting.id,
      participant.id,
    );
    const joinType =
      participant.identityType === 'GUEST'
        ? 'guest'
        : participant.userId
          ? 'authenticated'
          : 'meet';
    this.metrics?.observeJoin(joinType, Date.now() - joinStarted);
    logMeetingRtc(this.logger, {
      event: 'join',
      meetingId: meeting.id,
      participantId: participant.id,
      identity: lkIdentity,
      joinType,
      join_duration_ms: Date.now() - joinStarted,
    });
    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      organizationId: meeting.organizationId,
      identityType: participant.identityType,
      sessionSecret,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
      handsRaised:
        (await this.sessionService.get(meeting.id))?.handsRaised ?? {},
      mediaDefaults: await this.meetingMediaDefaults(meeting, participant),
      joinToken: meeting.joinToken,
      meetingCode: meeting.meetingCode,
      title: meeting.title,
    };
  }

  async guestJoin(
    joinToken: string,
    body: {
      displayName: string;
      email?: string;
      passcode?: string;
      callerKey?: string;
      guestDeviceToken?: string;
    },
    skipWaitingRoom = false,
  ): Promise<Record<string, unknown>> {
    return this.joinWithIdentityContext(
      joinToken,
      {
        kind: 'guest',
        displayName: body.displayName?.trim() || 'Guest',
        email: body.email?.trim().toLowerCase(),
      },
      body,
      skipWaitingRoom,
    );
  }

  async checkOrgFeature(
    orgIdOrJoin: { orgId?: string; joinToken?: string; featureKey: string },
  ): Promise<{ allowed: boolean }> {
    let orgId = orgIdOrJoin.orgId;
    if (!orgId && orgIdOrJoin.joinToken) {
      const meeting = await this.meetingRepo.findOne({
        where: { joinToken: orgIdOrJoin.joinToken },
      });
      orgId = meeting?.organizationId;
    }
    if (!orgId) return { allowed: false };
    if (this.personalMeetOrgService.isPersonalOrg(orgId)) {
      return { allowed: true };
    }
    try {
      const result = await firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.CHECK_FEATURE, {
            orgId,
            featureKey: orgIdOrJoin.featureKey,
          })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      // Parent gate: sub-features also require collab.meetings
      if (orgIdOrJoin.featureKey.startsWith('collab.meetings.')) {
        const parent = await firstValueFrom(
          this.billingClient
            .send(NATS_PATTERNS.BILLING.CHECK_FEATURE, {
              orgId,
              featureKey: 'collab.meetings',
            })
            .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
        );
        if (!parent?.allowed) return { allowed: false };
      }
      let allowed = Boolean(result?.allowed);
      const effective = await this.orgMeetPolicyService.getEffective(orgId);
      const key = orgIdOrJoin.featureKey;
      if (key === 'collab.meetings.chat' && !effective.allowGuestChat.enabled) {
        allowed = false;
      }
      if (
        key === 'collab.meetings.attachments' &&
        !effective.allowGuestAttachments.enabled
      ) {
        allowed = false;
      }
      if (
        key === 'collab.meetings.recording' &&
        !effective.allowCloudRecording.enabled
      ) {
        allowed = false;
      }
      if (
        key === 'collab.meetings.whiteboard' &&
        !effective.allowWhiteboard.enabled
      ) {
        allowed = false;
      }
      if (key === 'collab.meetings.livedoc' && !effective.allowLiveNotes.enabled) {
        allowed = false;
      }
      return { allowed };
    } catch {
      return { allowed: false };
    }
  }

  private async findMeetingByCode(codeRaw: string): Promise<Meeting> {
    const code = normalizeMeetingCode(codeRaw);
    const meeting = await this.meetingRepo.findOne({ where: { meetingCode: code } });
    if (!meeting || meeting.status === 'cancelled') {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting not found',
      });
    }
    return meeting;
  }

  private async notifyWaitingUpdated(meeting: Meeting): Promise<void> {
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        { type: 'meeting.waiting_updated', meetingId: meeting.id },
        'meeting.control',
      );
    } catch {
      /* non-fatal */
    }
  }

  async createInstant(
    userId: string,
    orgId: string,
    input: CreateInstantMeetingInput,
  ): Promise<Record<string, unknown>> {
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertInstantAllowed(effective);
    await this.assertConcurrentLiveCap(orgId, effective);

    const now = new Date();
    const endsAt = new Date(
      now.getTime() + INSTANT_MEETING_DURATION_MINUTES * 60_000,
    );
    const passcodeEnabled = this.orgMeetPolicyService.resolvePasscodeEnabledForCreate(
      effective,
      input.passcodeEnabled,
      'instant',
    );
    const plainPasscode = passcodeEnabled ? generatePasscode() : null;
    const orgId8 = orgId.replace(/-/g, '').slice(0, 8);
    const joinToken = generateJoinToken();
    const meetingCode = await allocateUniqueMeetingCode(this.meetingRepo);
    const settings: MeetingSettings = {
      muteOnEntry: input.muteOnEntry ?? false,
      maxParticipants: input.maxParticipants ?? DEFAULT_MAX_PARTICIPANTS,
      waitingRoomEnabled: this.orgMeetPolicyService.resolveWaitingRoomForCreate(
        effective,
        input.waitingRoomEnabled,
        'instant',
      ),
      locked: false,
      joinBeforeHost: input.joinBeforeHost ?? true,
      screenSharePolicy: 'everyone',
      allowScreenShareTakeover: true,
    };

    const livekitRoom = `rwptms-meeting-${orgId8}-${randomUUID()}`;
    const meeting = await this.meetingRepo.save(
      this.meetingRepo.create({
        organizationId: orgId,
        hostUserId: userId,
        title: input.title?.trim() || 'Instant meeting',
        description: null,
        startsAt: now,
        endsAt,
        timezone: 'UTC',
        status: 'live',
        kind: 'instant',
        livekitRoom,
        joinToken,
        meetingCode,
        passcodeEnabled,
        passcodeHash: plainPasscode ? hashPasscode(plainPasscode) : null,
        reminderEmailEnabled: false,
        settings,
        linkedTaskIds: [],
      }),
    );

    const hostProfile = await this.resolveUserDisplay(userId, orgId);
    await this.participantRepo.save(
      this.participantRepo.create({
        meetingId: meeting.id,
        participantType: 'internal',
        userId,
        email: hostProfile.email || null,
        displayName: hostProfile.displayName,
        role: 'host',
        joinSource: 'invited',
        invitedBy: userId,
        invitedAt: now,
      }),
    );

    if (input.participantUserIds?.length || input.externalEmails?.length) {
      await this.addParticipants(meeting.id, userId, orgId, {
        userIds: input.participantUserIds,
        emails: input.externalEmails,
      });
    }

    const loaded = await this.meetingRepo.findOne({
      where: { id: meeting.id },
      relations: ['participants'],
    });
    return {
      ...this.serializeMeeting(loaded!, plainPasscode, joinToken),
    };
  }

  /** Retired: anonymous create. Use TaskioMeetService.createInstant with Meet JWT. */
  async createPublicInstant(
    _input: CreatePublicInstantInput,
  ): Promise<Record<string, unknown>> {
    throw new RpcException({
      code: 'MEET_AUTH_REQUIRED',
      message:
        'Sign in to Taskio Meet to create a meeting. Use POST /v1/meet/instant with a Meet session token.',
    });
  }

  /** Retired: anonymous schedule. Use TaskioMeetService.createScheduled with Meet JWT. */
  async createPublicScheduled(
    _input: CreatePublicScheduledInput,
  ): Promise<Record<string, unknown>> {
    throw new RpcException({
      code: 'MEET_AUTH_REQUIRED',
      message:
        'Sign in to Taskio Meet to schedule a meeting. Use POST /v1/meet/schedule with a Meet session token.',
    });
  }

  /** Re-enter LiveKit as host using the one-time-issued hostSecret. */
  async hostClaim(
    joinToken: string,
    body: { hostSecret: string; displayName?: string },
  ): Promise<Record<string, unknown>> {
    const joinStarted = Date.now();
    const { occurrence: meeting } = await this.resolveOccurrenceForJoinToken(
      joinToken,
      { requireJoinable: true },
    );
    await this.assertHostAccess(meeting, { hostSecret: body.hostSecret });
    this.assertJoinWindow(meeting);

    const displayName = body.displayName?.trim() || 'Host';
    const hostState = await this.hostService.getHostState(meeting.id);
    let participant = hostState?.originalHostParticipantId
      ? await this.participantRepo.findOne({
          where: {
            id: hostState.originalHostParticipantId,
            meetingId: meeting.id,
          },
        })
      : null;
    if (!participant) {
      participant = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, role: 'host' },
      });
    }
    if (!participant) {
      participant = await this.participantRepo.save(
        this.participantRepo.create({
          meetingId: meeting.id,
          participantType: 'external',
          userId: null,
          email: null,
          displayName,
          role: 'host',
          joinSource: 'link',
          joinedAt: new Date(),
        }),
      );
    } else {
      participant.displayName = displayName;
      participant.joinedAt = new Date();
      participant.leftAt = null;
      await this.participantRepo.save(participant);
    }

    await this.assertParticipantNotBanned(meeting.id, participant);

    const moderation = await this.sessionService.getModerationState(meeting.id);
    const lk = await this.issueLivekitJoin(
      meeting,
      `host-${participant.id}`,
      displayName,
      {
        skipCapacityCheck: true,
        canPublishSources: await this.meetingPublishSources(meeting, participant),
        metadata: { role: 'host', participantId: participant.id },
      },
    );
    await this.sessionService.addParticipant(
      meeting.id,
      meeting.organizationId,
      {
        participantId: participant.id,
        userId: null,
        displayName,
        identity: `host-${participant.id}`,
        joinedAt: new Date().toISOString(),
      },
    );
    await this.hostService.onParticipantJoined(meeting.id, participant.id);
    await this.admitJoinBeforeHostWaiters(meeting);
    const sessionSecret = await this.issueRefreshSecret(
      meeting.id,
      participant.id,
    );
    this.metrics?.observeJoin('host_claim', Date.now() - joinStarted);
    logMeetingRtc(this.logger, {
      event: 'join',
      meetingId: meeting.id,
      participantId: participant.id,
      identity: `host-${participant.id}`,
      joinType: 'host_claim',
      join_duration_ms: Date.now() - joinStarted,
    });
    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      organizationId: meeting.organizationId,
      title: meeting.title,
      meetingCode: meeting.meetingCode,
      joinToken: meeting.joinToken,
      joinUrl: meeting.joinToken ? this.buildJoinUrl(meeting.joinToken) : null,
      sessionSecret,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
      handsRaised:
        (await this.sessionService.get(meeting.id))?.handsRaised ?? {},
      hostSecret: body.hostSecret,
      mediaDefaults: await this.meetingMediaDefaults(meeting, participant),
    };
  }

  async refreshLivekitToken(
    input: RefreshLivekitTokenInput,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeetingForRefresh(input);
    this.assertJoinWindow(meeting);
    if (meeting.status !== 'live' && meeting.status !== 'scheduled') {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'This meeting is no longer active',
      });
    }

    const participant = await this.resolveRefreshParticipant(meeting, input);
    await this.assertParticipantNotBanned(meeting.id, participant);
    const refreshGuestHash = verifyGuestDeviceToken(input.guestDeviceToken);
    if (refreshGuestHash) {
      await this.assertJoinIdentityNotBanned(meeting.id, {
        guestDeviceHash: refreshGuestHash,
      });
    }

    const roster = await this.sessionService.listParticipants(meeting.id);
    const live = roster.find((p) => p.participantId === participant.id);
    const device = input.sessionId
      ? await this.sessionService.getDeviceBySessionId(meeting.id, input.sessionId)
      : null;
    if (input.userId) {
      if (!device || device.userId !== input.userId) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Device session not found for this user',
        });
      }
    }

    const identity =
      device?.identity ||
      live?.identity ||
      (participant.identityType === 'GUEST'
        ? `guest-${participant.id}`
        : participant.role === 'host'
          ? `host-${participant.id}`
          : participant.userId
            ? primaryLivekitIdentity(participant.userId)
            : `user-${participant.id}`);

    await this.restoreParticipantAfterDrop(meeting, participant, identity);

    const isHost =
      participant.role === 'host' ||
      participant.role === 'co_host' ||
      (await this.hostService.isActiveHostParticipant(meeting.id, participant.id));

    const displayName =
      participant.displayName || live?.displayName || 'Participant';
    const lk = await this.issueLivekitJoin(meeting, identity, displayName, {
      skipCapacityCheck: true,
      roomAdmin: isHost,
      canPublishSources: await this.meetingPublishSources(meeting, participant),
      metadata: {
        role: isHost
          ? participant.role === 'co_host'
            ? 'co_host'
            : 'host'
          : participant.role,
        participantId: participant.id,
        identityType: participant.identityType,
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
        ...(participant.userId ? { userId: participant.userId } : {}),
      },
    });

    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      identity,
      role: isHost
        ? participant.role === 'co_host'
          ? 'co_host'
          : 'host'
        : participant.role,
      roomAdmin: isHost,
      handsRaised:
        (await this.sessionService.get(meeting.id))?.handsRaised ?? {},
    };
  }

  private async resolveMeetingForRefresh(
    input: RefreshLivekitTokenInput,
  ): Promise<Meeting> {
    if (input.joinToken) {
      const { occurrence } = await this.resolveOccurrenceForJoinToken(
        input.joinToken,
        { requireJoinable: true },
      );
      return occurrence;
    }
    if (!input.meetingId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'meetingId or joinToken is required',
      });
    }
    return this.getMeetingOrThrow(input.meetingId, input.orgId);
  }

  private async resolveTelemetryParticipant(
    meeting: Meeting,
    input: {
      userId?: string;
      taskioIdentityId?: string;
      participantId?: string;
      sessionSecret?: string;
      hostSecret?: string;
    },
  ): Promise<MeetingParticipant> {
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
    if (input.participantId && input.sessionSecret) {
      const ok = await this.verifyRefreshSecret(
        meeting.id,
        input.participantId,
        input.sessionSecret,
      );
      if (!ok) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid session secret',
        });
      }
      const row = await this.participantRepo.findOne({
        where: { id: input.participantId, meetingId: meeting.id },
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
      code: 'FORBIDDEN',
      message: 'Telemetry requires a meeting participant',
    });
  }

  private async resolveRefreshParticipant(
    meeting: Meeting,
    input: RefreshLivekitTokenInput,
  ): Promise<MeetingParticipant> {
    if (input.hostSecret) {
      await this.assertHostAccess(meeting, { hostSecret: input.hostSecret });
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

    if (input.userId) {
      if (!input.sessionId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'sessionId is required',
        });
      }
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

    if (input.sessionSecret) {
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

    if (input.ticketId) {
      const ticket = await this.sessionService.getWaitingTicket(
        meeting.id,
        input.ticketId,
      );
      if (!ticket || ticket.status !== 'admitted') {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Invalid waiting ticket',
        });
      }
      this.assertTicketSecret(ticket, input.ticketSecret);
      if (ticket.participantId && ticket.participantId !== participantId) {
        throw new RpcException({
          code: 'UNAUTHORIZED',
          message: 'Waiting ticket does not match participant',
        });
      }
      return row;
    }

    throw new RpcException({
      code: 'UNAUTHORIZED',
      message: 'sessionSecret or ticketId and ticketSecret are required',
    });
  }

  private async assertJoinIdentityNotBanned(
    meetingId: string,
    keys: {
      userId?: string | null;
      taskioIdentityId?: string | null;
      email?: string | null;
      externalProvider?: string | null;
      externalSubjectId?: string | null;
      guestDeviceHash?: string | null;
    },
  ): Promise<void> {
    const members = [
      keys.userId,
      keys.taskioIdentityId,
      keys.email ? `email:${keys.email.trim().toLowerCase()}` : null,
      keys.externalProvider && keys.externalSubjectId
        ? `external:${keys.externalProvider}:${keys.externalSubjectId}`
        : null,
      keys.guestDeviceHash ? guestDeviceBanKey(keys.guestDeviceHash) : null,
    ].filter((value): value is string => Boolean(value));
    if (!members.length) return;
    if (this.banService) {
      if (await this.banService.isAnyKeyBanned(meetingId, members)) {
        throw new RpcException({
          code: 'PARTICIPANT_BANNED',
          message: 'You are banned from this meeting',
        });
      }
      return;
    }
    for (const member of members) {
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

  private async assertParticipantNotBanned(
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
        participant.email ? `email:${participant.email.trim().toLowerCase()}` : null,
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
    // A LiveKit drop marks leftAt, but the same admitted participant must be
    // able to refresh back in. A host kick is different: that seat stays closed.
    if (participant.lifecycleStatus === 'kicked') {
      throw new RpcException({
        code: 'PARTICIPANT_REMOVED',
        message: 'You were removed from this meeting',
      });
    }
  }

  private async restoreParticipantAfterDrop(
    meeting: Meeting,
    participant: MeetingParticipant,
    identity: string,
  ): Promise<void> {
    const roster = await this.sessionService.listParticipants(meeting.id);
    const live = roster.some((row) => row.participantId === participant.id);
    const seated =
      !participant.lifecycleStatus || participant.lifecycleStatus === 'joined';
    if (!participant.leftAt && live && seated) {
      return;
    }
    participant.leftAt = null;
    participant.lifecycleStatus = 'joined';
    participant.joinedAt = participant.joinedAt ?? new Date();
    await this.participantRepo.save(participant);
    await this.sessionService.addParticipant(meeting.id, meeting.organizationId, {
      participantId: participant.id,
      userId: participant.userId,
      displayName: participant.displayName || 'Participant',
      identity,
      joinedAt: new Date().toISOString(),
    });
  }

  private async issueRefreshSecret(
    meetingId: string,
    participantId: string,
  ): Promise<string> {
    const secret = randomBytes(24).toString('base64url');
    const hash = createHash('sha256').update(secret).digest('hex');
    await this.redis.set(
      meetingRefreshSecretKey(meetingId, participantId),
      hash,
      ROOM_FLAG_TTL_SEC,
    );
    return secret;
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

  async resolveCodeForMember(
    userId: string,
    orgId: string,
    codeRaw: string,
  ): Promise<Record<string, unknown>> {
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertMemberMeetEnabled(effective);
    const meeting = await this.findMeetingByCode(codeRaw);
    await this.ensureMeetingCode(meeting);
    const token = meeting.joinToken ?? (await this.getSeriesJoinToken(meeting));
    return {
      meetingId: meeting.id,
      title: meeting.title,
      status: meeting.status,
      joinUrl: this.buildJoinUrl(token),
      meetingCode: meeting.meetingCode,
      passcodeEnabled: meeting.passcodeEnabled,
    };
  }

  async joinByCodeAuthenticated(
    userId: string,
    orgId: string,
    codeRaw: string,
    options?: JoinAuthenticatedOptions,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.findMeetingByCode(codeRaw);
    return this.joinAuthenticated(meeting.id, userId, orgId, options);
  }

  async getPublicPreviewByCode(codeRaw: string): Promise<Record<string, unknown>> {
    const meeting = await this.findMeetingByCode(codeRaw);
    if (!meeting.joinToken) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting join link is unavailable',
      });
    }
    return this.getPublicPreview(meeting.joinToken);
  }

  async guestJoinByCode(
    codeRaw: string,
    body: {
      displayName: string;
      email?: string;
      passcode?: string;
      callerKey?: string;
      guestDeviceToken?: string;
    },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.findMeetingByCode(codeRaw);
    if (!meeting.joinToken) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting join link is unavailable',
      });
    }
    return this.guestJoin(meeting.joinToken, body);
  }

  async getOrgMeetPolicy(orgId: string): Promise<Record<string, unknown>> {
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    return { policy: effective.raw, effectivePolicy: effective };
  }

  async patchOrgMeetPolicy(
    orgId: string,
    patch: OrgMeetPolicyPatch,
  ): Promise<Record<string, unknown>> {
    const effective = await this.orgMeetPolicyService.update(orgId, patch);
    return { policy: effective.raw, effectivePolicy: effective };
  }

  async listWaiting(
    meetingId: string,
    userId?: string,
    orgId?: string,
    hostSecret?: string,
    taskioIdentityId?: string,
    participantId?: string,
    sessionSecret?: string,
  ): Promise<{ waiting: unknown[] }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
      participantId,
      sessionSecret,
    });
    const tickets = await this.sessionService.listWaitingTickets(meetingId, 'waiting');
    return {
      waiting: tickets.map((t) => ({
        ticketId: t.ticketId,
        displayName: t.displayName,
        email: t.email,
        userId: t.userId,
        isGuest: t.isGuest,
        requestedAt: t.requestedAt,
      })),
    };
  }

  async admitWaiting(
    meetingId: string,
    userId: string | undefined,
    orgId: string | undefined,
    ticketId: string,
    hostSecret?: string,
    taskioIdentityId?: string,
    participantId?: string,
    sessionSecret?: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
      participantId,
      sessionSecret,
    });
    await this.sessionService.updateWaitingTicket(
      meetingId,
      meeting.organizationId,
      ticketId,
      { status: 'admitted', resolvedAt: new Date().toISOString() },
    );
    await this.notifyWaitingUpdated(meeting);
    return { success: true };
  }

  async denyWaiting(
    meetingId: string,
    userId: string | undefined,
    orgId: string | undefined,
    ticketId: string,
    hostSecret?: string,
    taskioIdentityId?: string,
    participantId?: string,
    sessionSecret?: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
      participantId,
      sessionSecret,
    });
    await this.sessionService.updateWaitingTicket(
      meetingId,
      meeting.organizationId,
      ticketId,
      { status: 'denied', resolvedAt: new Date().toISOString() },
    );
    await this.notifyWaitingUpdated(meeting);
    return { success: true };
  }

  async admitAllWaiting(
    meetingId: string,
    userId?: string,
    orgId?: string,
    hostSecret?: string,
    taskioIdentityId?: string,
    participantId?: string,
    sessionSecret?: string,
  ): Promise<{ admitted: number }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
      participantId,
      sessionSecret,
    });
    const tickets = await this.sessionService.listWaitingTickets(meetingId, 'waiting');
    for (const t of tickets) {
      await this.sessionService.updateWaitingTicket(
        meetingId,
        meeting.organizationId,
        t.ticketId,
        { status: 'admitted', resolvedAt: new Date().toISOString() },
      );
    }
    await this.notifyWaitingUpdated(meeting);
    return { admitted: tickets.length };
  }

  async pollWaiting(
    meetingId: string,
    ticketId: string,
    joinToken?: string,
    code?: string,
    ticketSecret?: string,
  ): Promise<Record<string, unknown>> {
    const meeting = code
      ? await this.findMeetingByCode(code)
      : joinToken
        ? (await this.resolveOccurrenceForJoinToken(joinToken)).occurrence
        : meetingId
          ? await this.meetingRepo.findOne({ where: { id: meetingId } })
          : null;
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    const ticket = await this.sessionService.getWaitingTicket(meeting.id, ticketId);
    if (!ticket) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Waiting ticket not found' });
    }
    this.assertTicketSecret(ticket, ticketSecret);
    if (ticket.status === 'waiting') {
      return { status: 'waiting' };
    }
    if (ticket.status === 'denied') {
      return { status: 'denied' };
    }
    if (ticket.status !== 'admitted' && ticket.status !== 'redeemed') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Invalid waiting ticket',
      });
    }

    const caller = this.hashTicketSecret(ticketSecret!);
    const redeemed = await this.sessionService.redeemWaitingTicket(
      meeting.id,
      ticketId,
      caller,
    );
    if (redeemed.result === 'taken') {
      throw new RpcException({
        code: 'WAITING_TICKET_REDEEMED',
        message: 'This waiting ticket has already been used',
      });
    }
    if (redeemed.result === 'replay') {
      const payload = redeemed.ticket?.joinPayload;
      if (payload) {
        const replayParticipantId =
          ticket.participantId ??
          (typeof payload.participantId === 'string'
            ? payload.participantId
            : null);
        if (replayParticipantId) {
          const replayParticipant = await this.participantRepo.findOne({
            where: { id: replayParticipantId, meetingId: meeting.id },
          });
          if (replayParticipant) {
            await this.assertParticipantNotBanned(meeting.id, replayParticipant);
          }
        } else if (ticket.userId) {
          await this.assertJoinIdentityNotBanned(meeting.id, {
            userId: ticket.userId,
          });
        }
        const replayHash =
          typeof (ticket.joinContext as { guestDeviceHash?: unknown } | undefined)
            ?.guestDeviceHash === 'string'
            ? (ticket.joinContext as { guestDeviceHash: string }).guestDeviceHash
            : null;
        if (replayHash) {
          await this.assertJoinIdentityNotBanned(meeting.id, {
            guestDeviceHash: replayHash,
          });
        }
        return { status: 'admitted', ...payload };
      }
    }
    if (redeemed.result !== 'claimed' && redeemed.result !== 'replay') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Invalid waiting ticket',
      });
    }

    const joinPayload = await this.issueJoinForAdmittedTicket(meeting, ticket);
    await this.sessionService.updateWaitingTicket(
      meeting.id,
      meeting.organizationId,
      ticketId,
      { joinPayload },
    );
    return { status: 'admitted', ...joinPayload };
  }

  private async issueJoinForAdmittedTicket(
    meeting: Meeting,
    ticket: MeetingWaitingTicket,
  ): Promise<Record<string, unknown>> {
    const ctx = ticket.joinContext as {
      displayName?: string;
      email?: string;
      passcode?: string;
      identityContext?: JoinIdentityContext;
      mode?: MeetingJoinMode;
      device?: JoinDeviceInput;
      callerKey?: string;
      guestDeviceHash?: string | null;
      guestDeviceToken?: string | null;
    };
    if (ctx.guestDeviceHash) {
      await this.assertJoinIdentityNotBanned(meeting.id, {
        guestDeviceHash: ctx.guestDeviceHash,
      });
    }
    if (ctx.identityContext) {
      return this.joinWithIdentityContext(
        meeting.joinToken!,
        ctx.identityContext,
        {
          passcode: ctx.passcode,
          callerKey: ctx.callerKey ?? `ticket:${ticket.ticketId}`,
          guestDeviceToken: ctx.guestDeviceToken ?? undefined,
        },
        true,
      );
    }
    if (ticket.taskioIdentityId) {
      const identity = await this.meetingIdentityService.getTaskioIdentity(
        ticket.taskioIdentityId,
      );
      if (!identity) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Taskio identity not found',
        });
      }
      return this.joinWithIdentityContext(
        meeting.joinToken!,
        { kind: 'taskio_user', identity },
        { passcode: ctx.passcode, callerKey: ctx.callerKey ?? `ticket:${ticket.ticketId}` },
        true,
      );
    }
    if (ticket.isGuest) {
      return this.guestJoin(
        meeting.joinToken!,
        {
          displayName: ctx.displayName ?? ticket.displayName,
          email: ctx.email ?? ticket.email ?? undefined,
          passcode: ctx.passcode,
          callerKey: ctx.callerKey ?? `ticket:${ticket.ticketId}`,
          guestDeviceToken: ctx.guestDeviceToken ?? undefined,
        },
        true,
      );
    }
    if (ticket.userId) {
      return this.joinAuthenticated(
        meeting.id,
        ticket.userId,
        meeting.organizationId,
        {
          mode: ctx.mode ?? 'auto',
          device: ctx.device,
          passcode: ctx.passcode,
          callerKey: ctx.callerKey ?? `user:${ticket.userId}`,
        },
        true,
      );
    }
    throw new RpcException({
      code: 'INVALID_STATE',
      message: 'Invalid waiting ticket',
    });
  }

  private issueTicketSecret(): { secret: string; hash: string } {
    const secret = randomBytes(24).toString('base64url');
    return { secret, hash: this.hashTicketSecret(secret) };
  }

  private hashTicketSecret(secret: string): string {
    return createHash('sha256').update(secret).digest('hex');
  }

  private assertTicketSecret(
    ticket: MeetingWaitingTicket,
    ticketSecret?: string,
  ): void {
    if (!ticketSecret) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'ticketSecret is required',
      });
    }
    const expected = ticket.ticketSecretHash;
    if (!expected) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid ticket secret',
      });
    }
    const actual = this.hashTicketSecret(ticketSecret);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(actual, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'Invalid ticket secret',
      });
    }
  }

  async lockMeeting(
    meetingId: string,
    userId?: string,
    orgId?: string,
    hostSecret?: string,
    taskioIdentityId?: string,
  ): Promise<Record<string, unknown>> {
    // Lock/unlock: host or co-host for portal JWT, Meet JWT, and hostSecret.
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
    });
    meeting.settings = { ...meeting.settings, locked: true };
    await this.meetingRepo.save(meeting);
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.LOCK_CHANGED,
          legacyType: MEETING_CONTROL_TYPES.ROOM_LOCKED,
          meetingId: meeting.id,
          locked: true,
        },
        'meeting.control',
      );
    } catch {
      /* non-fatal */
    }
    return this.serializeMeeting(meeting);
  }

  async unlockMeeting(
    meetingId: string,
    userId?: string,
    orgId?: string,
    hostSecret?: string,
    taskioIdentityId?: string,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
    });
    meeting.settings = { ...meeting.settings, locked: false };
    await this.meetingRepo.save(meeting);
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.LOCK_CHANGED,
          legacyType: MEETING_CONTROL_TYPES.ROOM_LOCKED,
          meetingId: meeting.id,
          locked: false,
        },
        'meeting.control',
      );
    } catch {
      /* non-fatal */
    }
    return this.serializeMeeting(meeting);
  }

  async processReminders(): Promise<number> {
    const now = new Date();
    const minStart = new Date(now.getTime() + 14 * 60_000);
    const maxStart = new Date(now.getTime() + 16 * 60_000);

    const meetings = await this.meetingRepo.find({
      where: {
        reminderEmailEnabled: true,
        status: 'scheduled',
        reminderEmailSentAt: IsNull(),
      },
    });

    let sent = 0;
    for (const meeting of meetings) {
      if (
        meeting.startsAt < minStart ||
        meeting.startsAt > maxStart
      ) {
        continue;
      }

      const participants = await this.participantRepo.find({
        where: { meetingId: meeting.id, joinSource: 'invited' },
      });
      const ctx = await this.resolveEventContext(meeting, null);

      for (const p of participants) {
        if (!p.email) continue;
        this.emitMeetingEvent('meeting.reminder_due', meeting, p, ctx);
      }

      meeting.reminderEmailSentAt = new Date();
      await this.meetingRepo.save(meeting);
      sent++;
    }
    return sent;
  }
}
