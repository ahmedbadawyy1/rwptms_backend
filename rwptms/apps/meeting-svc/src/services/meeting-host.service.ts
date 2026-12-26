/**
 * Server-authoritative meeting host transfer (BE-08 / contracts §6.1).
 *
 * Grace expiry across multiple meeting-svc instances
 * -------------------------------------------------
 * On host leave we SET `meeting:host-grace:<meetingId>` with a 15s TTL and
 * SADD the meeting id onto `meeting:host-grace-index`. Redis keyspace
 * notifications are not required. Every instance:
 *   1. schedules a local timeout at T+15s (best-effort; lost if that process dies)
 *   2. polls the index every 1s and evaluates any meeting whose grace key is gone
 * Evaluation always takes `SET lock:host-transfer:<meetingId> 1 NX PX 5000`, so
 * two instances (or a timeout plus a poll) cannot promote two successors.
 */
import { randomUUID } from 'crypto';
import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  MEETING_CONTROL_TOPIC,
  MEETING_CONTROL_TYPES,
  listLivekitParticipants,
  pickLivekitConfigFromEnv,
  sendLivekitRoomData,
  updateLivekitParticipantGrant,
  type LivekitConfig,
} from '@rwptms/shared';
import { mergeLivekitParticipantMetadata } from '../utils/livekit-metadata.util';
import { Meeting, MeetingParticipant } from '../entities';
import {
  MEET_HOST_GRACE_SECONDS,
  MEET_HOST_TRANSFER_LOCK_MS,
  MEET_HOST_TRANSFER_METRIC_KEY,
} from '../constants/meeting.enums';
import { isUuid, parseLivekitIdentity } from '../utils/livekit-identity.util';
import { RedisService } from './redis.service';
import {
  MeetingSessionService,
  type SessionParticipant,
} from './meeting-session.service';
import {
  computeMeetingPublishSources,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';
import { MeetingScreenShareService } from './meeting-screen-share.service';
import { MeetingMetricsService } from './meeting-metrics.service';
import { logMeetingRtc } from '../utils/meeting-rtc-log';

export const MEETING_HOST_HASH_PREFIX = 'meeting:host:';
export const MEETING_HOST_GRACE_PREFIX = 'meeting:host-grace:';
export const MEETING_HOST_GRACE_INDEX = 'meeting:host-grace-index';
export const MEETING_HOST_TRANSFER_LOCK_PREFIX = 'lock:host-transfer:';

export type HostReclaimPolicy = 'auto' | 'manual';

export interface MeetingHostState {
  activeHostParticipantId: string;
  originalHostParticipantId: string;
  coHostParticipantIds: string[];
  hostGraceUntil: string | null;
  version: number;
}

export interface HostSuccessorCandidate {
  participantId: string;
  joinedAt: string;
  connected: boolean;
  role?: string | null;
  userId?: string | null;
  taskioIdentityId?: string | null;
  identityType?: string | null;
  identity?: string | null;
  isCoHost?: boolean;
}

export function meetingHostHashKey(meetingId: string): string {
  return `${MEETING_HOST_HASH_PREFIX}${meetingId}`;
}

export function meetingHostGraceKey(meetingId: string): string {
  return `${MEETING_HOST_GRACE_PREFIX}${meetingId}`;
}

export function meetingHostTransferLockKey(meetingId: string): string {
  return `${MEETING_HOST_TRANSFER_LOCK_PREFIX}${meetingId}`;
}

const RELEASE_HOST_TRANSFER_LOCK_LUA = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0
`;

export function compareJoinedAtThenParticipantId(
  a: { joinedAt: string; participantId: string },
  b: { joinedAt: string; participantId: string },
): number {
  const byJoin = a.joinedAt.localeCompare(b.joinedAt);
  if (byJoin !== 0) return byJoin;
  return a.participantId.localeCompare(b.participantId);
}

function isAuthenticatedCandidate(c: HostSuccessorCandidate): boolean {
  if (c.userId) return true;
  if (c.taskioIdentityId) return true;
  if (
    c.identityType === 'TASKIO_USER' ||
    c.identityType === 'EXTERNAL_AUTHENTICATED'
  ) {
    return true;
  }
  const identity = c.identity ?? '';
  return identity.startsWith('u:') || identity.startsWith('user-');
}

function isCoHostCandidate(
  c: HostSuccessorCandidate,
  coHostIds: Set<string>,
): boolean {
  return Boolean(c.isCoHost) || c.role === 'co_host' || coHostIds.has(c.participantId);
}

/**
 * Deterministic successor: connected co-hosts → authenticated org/Taskio users
 * → guests. Each bucket is ordered by (joinedAt ASC, participantId ASC).
 */
export function pickHostSuccessor(
  candidates: HostSuccessorCandidate[],
  coHostParticipantIds: string[] = [],
): HostSuccessorCandidate | null {
  const coHostIds = new Set(coHostParticipantIds);
  const connected = candidates.filter(
    (c) => c.connected && c.participantId,
  );
  if (!connected.length) return null;

  const coHosts = connected
    .filter((c) => isCoHostCandidate(c, coHostIds))
    .sort(compareJoinedAtThenParticipantId);
  if (coHosts[0]) return coHosts[0];

  const authed = connected
    .filter((c) => isAuthenticatedCandidate(c))
    .sort(compareJoinedAtThenParticipantId);
  if (authed[0]) return authed[0];

  const guests = [...connected].sort(compareJoinedAtThenParticipantId);
  return guests[0] ?? null;
}

@Injectable()
export class MeetingHostService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MeetingHostService.name);
  private readonly livekit: LivekitConfig;
  private readonly reclaimPolicy: HostReclaimPolicy;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private readonly localTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly sessionService: MeetingSessionService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @Optional()
    @Inject(forwardRef(() => MeetingScreenShareService))
    private readonly screenShare?: MeetingScreenShareService,
    @Optional() private readonly metrics?: MeetingMetricsService,
  ) {
    this.livekit = pickLivekitConfigFromEnv({
      LIVEKIT_API_KEY: this.config.get<string>('LIVEKIT_API_KEY'),
      LIVEKIT_API_SECRET: this.config.get<string>('LIVEKIT_API_SECRET'),
      LIVEKIT_WS_URL: this.config.get<string>('LIVEKIT_WS_URL'),
      LIVEKIT_HTTP_URL: this.config.get<string>('LIVEKIT_HTTP_URL'),
      NODE_ENV: process.env.NODE_ENV,
    });
    const raw = (
      this.config.get<string>('MEET_ORIGINAL_HOST_RECLAIM') ??
      process.env.MEET_ORIGINAL_HOST_RECLAIM ??
      'auto'
    )
      .trim()
      .toLowerCase();
    this.reclaimPolicy = raw === 'manual' ? 'manual' : 'auto';
  }

  onModuleInit(): void {
    this.pollTimer = setInterval(() => {
      void this.sweepExpiredHostGrace();
    }, 1000);
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const timer of this.localTimers.values()) {
      clearTimeout(timer);
    }
    this.localTimers.clear();
  }

  async getHostState(meetingId: string): Promise<MeetingHostState | null> {
    const raw = await this.redis.hgetall(meetingHostHashKey(meetingId));
    if (!raw?.activeHostParticipantId) return null;
    return this.parseHostState(raw);
  }

  async getOrEnsureHostState(
    meetingId: string,
  ): Promise<MeetingHostState | null> {
    return this.ensureHostState(meetingId);
  }

  async setCoHostParticipantIds(
    meetingId: string,
    coHostParticipantIds: string[],
  ): Promise<MeetingHostState | null> {
    const state = await this.ensureHostState(meetingId);
    if (!state) return null;
    const next: MeetingHostState = {
      ...state,
      coHostParticipantIds: [...new Set(coHostParticipantIds)],
      version: state.version + 1,
    };
    await this.writeHostState(meetingId, next);
    return next;
  }

  async userIsActiveHost(meeting: Meeting, userId: string): Promise<boolean> {
    const row = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, userId },
    });
    if (row && (await this.isActiveHostParticipant(meeting.id, row.id))) {
      return true;
    }
    const state = await this.getHostState(meeting.id);
    if (!state && meeting.hostUserId === userId) return true;
    if (state) {
      const active = await this.participantRepo.findOne({
        where: { id: state.activeHostParticipantId, meetingId: meeting.id },
      });
      if (active?.userId === userId) return true;
    }
    return false;
  }

  async taskioIdentityIsActiveHost(
    meeting: Meeting,
    taskioIdentityId: string,
  ): Promise<boolean> {
    const row = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, taskioIdentityId },
    });
    if (row && (await this.isActiveHostParticipant(meeting.id, row.id))) {
      return true;
    }
    const state = await this.getHostState(meeting.id);
    if (!state && meeting.organizerIdentityId === taskioIdentityId) return true;
    if (state) {
      const active = await this.participantRepo.findOne({
        where: { id: state.activeHostParticipantId, meetingId: meeting.id },
      });
      if (active?.taskioIdentityId === taskioIdentityId) return true;
    }
    return false;
  }

  async isActiveHostParticipant(
    meetingId: string,
    participantId: string,
  ): Promise<boolean> {
    const state = await this.ensureHostState(meetingId);
    if (state?.activeHostParticipantId) {
      return state.activeHostParticipantId === participantId;
    }
    const row = isUuid(participantId)
      ? await this.participantRepo.findOne({
          where: { id: participantId, meetingId },
        })
      : null;
    return row?.role === 'host';
  }

  /**
   * Host / co-host authorization. Checks participant role and the Redis
   * active host, not only `meeting.hostUserId` (which is left unchanged when
   * the successor has no workspace userId).
   */
  async userCanModerate(
    meeting: Meeting,
    userId: string,
  ): Promise<boolean> {
    const row = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, userId },
    });
    if (row && (row.role === 'host' || row.role === 'co_host')) {
      return true;
    }
    const state = await this.getHostState(meeting.id);
    if (state?.activeHostParticipantId && row?.id === state.activeHostParticipantId) {
      return true;
    }
    if (meeting.hostUserId && meeting.hostUserId === userId) {
      const hostRow = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, role: 'host' },
      });
      if (!hostRow || hostRow.userId === userId) return true;
    }
    return false;
  }

  async taskioIdentityCanModerate(
    meeting: Meeting,
    taskioIdentityId: string,
  ): Promise<boolean> {
    if (meeting.organizerIdentityId === taskioIdentityId) {
      const state = await this.getHostState(meeting.id);
      if (!state) return true;
      const original = await this.participantRepo.findOne({
        where: { id: state.originalHostParticipantId, meetingId: meeting.id },
      });
      if (!original || original.taskioIdentityId === taskioIdentityId) {
        const active = await this.participantRepo.findOne({
          where: { id: state.activeHostParticipantId, meetingId: meeting.id },
        });
        if (!active || active.taskioIdentityId === taskioIdentityId) return true;
        if (original?.role === 'co_host') return true;
      }
    }
    const rows = meeting.participants?.length
      ? meeting.participants
      : await this.participantRepo.find({ where: { meetingId: meeting.id } });
    return rows.some(
      (p) =>
        p.taskioIdentityId === taskioIdentityId &&
        (p.role === 'host' || p.role === 'co_host'),
    );
  }

  async handleHostLeft(
    meetingId: string,
    participantId: string,
  ): Promise<void> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting || meeting.status !== 'live') return;

    const state = await this.ensureHostState(meetingId);
    if (!state || state.activeHostParticipantId !== participantId) return;

    if (await this.redis.exists(meetingHostGraceKey(meetingId))) {
      return;
    }

    const graceUntilMs = Date.now() + MEET_HOST_GRACE_SECONDS * 1000;
    const graceUntil = new Date(graceUntilMs).toISOString();
    await this.redis.set(
      meetingHostGraceKey(meetingId),
      graceUntil,
      MEET_HOST_GRACE_SECONDS,
    );
    await this.redis.sadd(MEETING_HOST_GRACE_INDEX, meetingId);
    await this.redis.hsetFields(meetingHostHashKey(meetingId), {
      hostGraceUntil: graceUntil,
      version: String(state.version + 1),
    });

    this.scheduleLocalEvaluation(meetingId, MEET_HOST_GRACE_SECONDS * 1000);
    logMeetingRtc(this.logger, {
      event: 'host_left',
      meetingId,
      participantId,
      identity: null,
      graceUntil,
    });

    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.HOST_RECONNECTING,
          meetingId,
          graceUntil,
          participantId,
          hostParticipantId: participantId,
        },
        MEETING_CONTROL_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `host_reconnecting broadcast failed for ${meetingId}: ${(err as Error).message}`,
      );
    }
  }

  async onParticipantJoined(
    meetingId: string,
    participantId: string,
  ): Promise<void> {
    if (!isUuid(participantId)) return;
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting || meeting.status !== 'live') return;

    const state = await this.ensureHostState(meetingId);
    if (!state) return;

    // A join API call issues a token before the browser is actually in the
    // room. Cancelling grace on that call lets a leave-then-rejoin race keep
    // host with someone who already left, so the remaining people never
    // receive host.
    const present = await this.participantIsLive(meeting, participantId);

    if (
      state.activeHostParticipantId === participantId &&
      (await this.redis.exists(meetingHostGraceKey(meetingId)))
    ) {
      if (present) {
        await this.cancelGrace(meeting, 'grace_cancelled');
      }
      return;
    }

    if (
      this.reclaimPolicy === 'auto' &&
      state.originalHostParticipantId === participantId &&
      state.activeHostParticipantId !== participantId &&
      present
    ) {
      await this.reclaimOriginalHost(meeting, state);
    }
  }

  private async participantIsLive(
    meeting: Meeting,
    participantId: string,
  ): Promise<boolean> {
    const liveIdentities = await this.listConnectedIdentities(meeting);
    if (!liveIdentities) return false;
    return this.hostIsPresent(meeting.id, participantId, liveIdentities);
  }

  async onIdentityJoined(meetingId: string, identity: string): Promise<void> {
    const participantId = await this.resolveParticipantId(meetingId, identity);
    if (participantId) {
      await this.onParticipantJoined(meetingId, participantId);
    }
  }

  async cancelGraceForMeeting(meetingId: string): Promise<void> {
    this.clearLocalTimer(meetingId);
    await this.redis.del(meetingHostGraceKey(meetingId));
    await this.redis.srem(MEETING_HOST_GRACE_INDEX, meetingId);
    await this.redis.del(meetingHostTransferLockKey(meetingId));
    const hash = meetingHostHashKey(meetingId);
    if (await this.redis.exists(hash)) {
      await this.redis.hset(hash, 'hostGraceUntil', '');
    }
  }

  async sweepExpiredHostGrace(): Promise<void> {
    const meetingIds = await this.redis.smembers(MEETING_HOST_GRACE_INDEX);
    for (const meetingId of meetingIds) {
      const ttl = await this.redis.ttl(meetingHostGraceKey(meetingId));
      if (ttl > 0) continue;
      await this.evaluateHostTransfer(meetingId);
    }
  }

  async evaluateHostTransfer(meetingId: string): Promise<boolean> {
    const lockToken = randomUUID();
    const locked = await this.redis.setNxPx(
      meetingHostTransferLockKey(meetingId),
      lockToken,
      MEET_HOST_TRANSFER_LOCK_MS,
    );
    if (!locked) return false;

    try {
      if (await this.redis.exists(meetingHostGraceKey(meetingId))) {
        return false;
      }

      const meeting = await this.meetingRepo.findOne({
        where: { id: meetingId },
      });
      if (!meeting || meeting.status !== 'live') {
        await this.cancelGraceForMeeting(meetingId);
        return false;
      }

      const state = await this.ensureHostState(meetingId);
      if (!state) {
        await this.clearGraceIndex(meetingId);
        return false;
      }

      const liveIdentities = await this.listConnectedIdentities(meeting);
      if (
        await this.hostIsPresent(
          meetingId,
          state.activeHostParticipantId,
          liveIdentities,
        )
      ) {
        await this.cancelGrace(meeting, 'grace_cancelled');
        return false;
      }

      const candidates = await this.buildSuccessorCandidates(
        meetingId,
        state,
        liveIdentities,
      );
      const successor = pickHostSuccessor(
        candidates,
        state.coHostParticipantIds,
      );
      if (!successor) {
        await this.clearGraceIndex(meetingId);
        await this.redis.hset(meetingHostHashKey(meetingId), 'hostGraceUntil', '');
        return false;
      }

      await this.applyHostTransfer(meeting, state, successor.participantId, {
        reason: 'host_left',
        previousHostRole: 'attendee',
      });
      return true;
    } finally {
      await this.releaseHostTransferLock(meetingId, lockToken);
    }
  }

  private scheduleLocalEvaluation(meetingId: string, delayMs: number): void {
    this.clearLocalTimer(meetingId);
    const timer = setTimeout(() => {
      this.localTimers.delete(meetingId);
      void this.evaluateHostTransfer(meetingId);
    }, delayMs + 50);
    timer.unref?.();
    this.localTimers.set(meetingId, timer);
  }

  private clearLocalTimer(meetingId: string): void {
    const timer = this.localTimers.get(meetingId);
    if (timer) {
      clearTimeout(timer);
      this.localTimers.delete(meetingId);
    }
  }

  private async cancelGrace(
    meeting: Meeting,
    reason: 'grace_cancelled',
  ): Promise<void> {
    this.clearLocalTimer(meeting.id);
    await this.redis.del(meetingHostGraceKey(meeting.id));
    await this.redis.srem(MEETING_HOST_GRACE_INDEX, meeting.id);
    const state = await this.getHostState(meeting.id);
    await this.redis.hsetFields(meetingHostHashKey(meeting.id), {
      hostGraceUntil: '',
      version: String((state?.version ?? 0) + 1),
    });
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.HOST_CHANGED,
          meetingId: meeting.id,
          reason,
          participantId: state?.activeHostParticipantId ?? null,
          hostParticipantId: state?.activeHostParticipantId ?? null,
        },
        MEETING_CONTROL_TOPIC,
      );
    } catch (err) {
      this.logger.warn(
        `grace_cancelled broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }
  }

  private async reclaimOriginalHost(
    meeting: Meeting,
    state: MeetingHostState,
  ): Promise<void> {
    const lockToken = randomUUID();
    const locked = await this.redis.setNxPx(
      meetingHostTransferLockKey(meeting.id),
      lockToken,
      MEET_HOST_TRANSFER_LOCK_MS,
    );
    if (!locked) return;
    try {
      const latest = (await this.getHostState(meeting.id)) ?? state;
      if (latest.activeHostParticipantId === latest.originalHostParticipantId) {
        return;
      }
      await this.applyHostTransfer(
        meeting,
        latest,
        latest.originalHostParticipantId,
        { reason: 'original_host_reclaimed', previousHostRole: 'co_host' },
      );
    } finally {
      await this.releaseHostTransferLock(meeting.id, lockToken);
    }
  }

  private async releaseHostTransferLock(
    meetingId: string,
    token: string,
  ): Promise<void> {
    await this.redis.eval(
      RELEASE_HOST_TRANSFER_LOCK_LUA,
      [meetingHostTransferLockKey(meetingId)],
      [token],
    );
  }

  private async applyHostTransfer(
    meeting: Meeting,
    state: MeetingHostState,
    successorParticipantId: string,
    opts: {
      reason: 'host_left' | 'original_host_reclaimed';
      previousHostRole: 'attendee' | 'co_host';
    },
  ): Promise<void> {
    const previousHostId = state.activeHostParticipantId;
    const successor = await this.participantRepo.findOne({
      where: { id: successorParticipantId, meetingId: meeting.id },
    });
    if (!successor) return;

    const previous = isUuid(previousHostId)
      ? await this.participantRepo.findOne({
          where: { id: previousHostId, meetingId: meeting.id },
        })
      : null;

    if (previous && previous.id !== successor.id) {
      previous.role = opts.previousHostRole;
      await this.participantRepo.save(previous);
    }
    successor.role = 'host';
    await this.participantRepo.save(successor);

    if (successor.userId) {
      meeting.hostUserId = successor.userId;
      await this.meetingRepo.save(meeting);
    }

    const coHosts = new Set(state.coHostParticipantIds);
    if (opts.previousHostRole === 'co_host' && previous) {
      coHosts.add(previous.id);
    }
    coHosts.delete(successor.id);

    const nextVersion = state.version + 1;
    await this.redis.hsetFields(meetingHostHashKey(meeting.id), {
      activeHostParticipantId: successor.id,
      originalHostParticipantId: state.originalHostParticipantId,
      coHostParticipantIds: JSON.stringify([...coHosts]),
      hostGraceUntil: '',
      version: String(nextVersion),
    });
    await this.clearGraceIndex(meeting.id);

    const sessionParticipants = await this.sessionService.listParticipants(
      meeting.id,
    );
    const successorIdentities = await this.identitiesForParticipant(
      meeting.id,
      successor,
      sessionParticipants,
    );
    const previousIdentities = previous
      ? await this.identitiesForParticipant(
          meeting.id,
          previous,
          sessionParticipants,
        )
      : [];
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const policy = resolveScreenSharePolicy(meeting.settings);
    const successorSources = computeMeetingPublishSources({
      role: 'host',
      allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
      mutedByHost: false,
      screenSharePolicy: policy,
    });

    for (const identity of successorIdentities) {
      try {
        await updateLivekitParticipantGrant(
          this.livekit,
          meeting.livekitRoom,
          identity,
          {
            metadata: await mergeLivekitParticipantMetadata(
              this.livekit,
              meeting.livekitRoom,
              identity,
              {
                role: 'host',
                participantId: successor.id,
                identityType: successor.identityType,
              },
            ),
            roomAdmin: true,
            canPublishSources: successorSources,
          },
        );
      } catch (err) {
        this.logger.warn(
          `LiveKit host grant failed for ${identity}: ${(err as Error).message}`,
        );
      }
    }

    if (previous && previous.id !== successor.id) {
      const previousSources = computeMeetingPublishSources({
        role: opts.previousHostRole,
        allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
        mutedByHost: moderation.mutedByHost.includes(previous.id),
        screenSharePolicy: policy,
      });
      for (const identity of previousIdentities) {
        try {
          await updateLivekitParticipantGrant(
            this.livekit,
            meeting.livekitRoom,
            identity,
            {
              metadata: await mergeLivekitParticipantMetadata(
                this.livekit,
                meeting.livekitRoom,
                identity,
                {
                  role: opts.previousHostRole,
                  participantId: previous.id,
                  identityType: previous.identityType,
                },
              ),
              roomAdmin: opts.previousHostRole === 'co_host',
              canPublishSources: previousSources,
            },
          );
        } catch {
          /* previous host already left */
        }
      }
    }

    await this.screenShare?.reconcilePresenter(meeting);

    const successorSession = sessionParticipants.find(
      (p) => p.participantId === successor.id,
    );
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: MEETING_CONTROL_TYPES.HOST_CHANGED,
          meetingId: meeting.id,
          reason:
            opts.reason === 'original_host_reclaimed'
              ? 'reclaim'
              : opts.reason === 'host_left'
                ? 'transfer'
                : opts.reason,
          legacyReason: opts.reason,
          participantId: successor.id,
          hostParticipantId: successor.id,
          identity: successorSession?.identity ?? successorIdentities[0] ?? null,
          hostIdentity: successorSession?.identity ?? successorIdentities[0] ?? null,
          displayName: successor.displayName,
          previousHostParticipantId: previousHostId,
        },
        MEETING_CONTROL_TOPIC,
      );
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: 'host_changed',
        meetingId: meeting.id,
        identity: successorSession?.identity ?? successorIdentities[0] ?? null,
        displayName: successor.displayName,
        participantId: successor.id,
        reason: opts.reason,
      });
    } catch (err) {
      this.logger.warn(
        `host_changed broadcast failed for ${meeting.id}: ${(err as Error).message}`,
      );
    }

    try {
      await this.redis.incr(MEET_HOST_TRANSFER_METRIC_KEY);
    } catch {
      /* redis counter is best-effort */
    }
    this.metrics?.incHostTransfer(opts.reason);
    logMeetingRtc(this.logger, {
      event: 'host_transfer',
      meetingId: meeting.id,
      participantId: successor.id,
      identity: successorSession?.identity ?? successorIdentities[0] ?? null,
      reason: opts.reason,
      previousHostParticipantId: previousHostId,
    });
  }

  private async ensureHostState(
    meetingId: string,
  ): Promise<MeetingHostState | null> {
    const existing = await this.getHostState(meetingId);
    if (existing) return existing;

    const hostRow =
      (await this.participantRepo.findOne({
        where: { meetingId, role: 'host' },
      })) ??
      (await this.findHostByMeetingOwner(meetingId));
    if (!hostRow) return null;

    const coHosts = await this.participantRepo.find({
      where: { meetingId, role: 'co_host' },
    });
    const state: MeetingHostState = {
      activeHostParticipantId: hostRow.id,
      originalHostParticipantId: hostRow.id,
      coHostParticipantIds: coHosts.map((c) => c.id),
      hostGraceUntil: null,
      version: 1,
    };
    await this.writeHostState(meetingId, state);
    return state;
  }

  private async findHostByMeetingOwner(
    meetingId: string,
  ): Promise<MeetingParticipant | null> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting?.hostUserId) return null;
    return this.participantRepo.findOne({
      where: { meetingId, userId: meeting.hostUserId },
    });
  }

  private async writeHostState(
    meetingId: string,
    state: MeetingHostState,
  ): Promise<void> {
    await this.redis.hsetFields(meetingHostHashKey(meetingId), {
      activeHostParticipantId: state.activeHostParticipantId,
      originalHostParticipantId: state.originalHostParticipantId,
      coHostParticipantIds: JSON.stringify(state.coHostParticipantIds),
      hostGraceUntil: state.hostGraceUntil ?? '',
      version: String(state.version),
    });
    await this.redis.expire(meetingHostHashKey(meetingId), (4 * 60 + 10) * 60);
  }

  private parseHostState(raw: Record<string, string>): MeetingHostState {
    let coHostParticipantIds: string[] = [];
    try {
      const parsed = JSON.parse(raw.coHostParticipantIds || '[]') as unknown;
      if (Array.isArray(parsed)) {
        coHostParticipantIds = parsed.filter((id) => typeof id === 'string');
      }
    } catch {
      coHostParticipantIds = [];
    }
    return {
      activeHostParticipantId: raw.activeHostParticipantId,
      originalHostParticipantId:
        raw.originalHostParticipantId || raw.activeHostParticipantId,
      coHostParticipantIds,
      hostGraceUntil: raw.hostGraceUntil ? raw.hostGraceUntil : null,
      version: Number(raw.version || '1') || 1,
    };
  }

  private async listConnectedIdentities(
    meeting: Meeting,
  ): Promise<Set<string> | null> {
    try {
      const live = await listLivekitParticipants(
        this.livekit,
        meeting.livekitRoom,
      );
      const identities = new Set<string>();
      for (const row of live) {
        if (typeof row.identity === 'string' && row.identity) {
          identities.add(row.identity);
        }
      }
      return identities;
    } catch (err) {
      this.logger.warn(
        `listLivekitParticipants failed for ${meeting.id}: ${(err as Error).message}`,
      );
      return null;
    }
  }

  private async hostIsPresent(
    meetingId: string,
    hostParticipantId: string,
    liveIdentities: Set<string> | null,
  ): Promise<boolean> {
    if (liveIdentities) {
      for (const identity of liveIdentities) {
        const participantId = await this.resolveParticipantId(
          meetingId,
          identity,
        );
        if (participantId === hostParticipantId) return true;
      }
      return false;
    }
    const roster = await this.sessionService.listParticipants(meetingId);
    return roster.some((p) => p.participantId === hostParticipantId);
  }

  private async buildSuccessorCandidates(
    meetingId: string,
    state: MeetingHostState,
    liveIdentities: Set<string> | null,
  ): Promise<HostSuccessorCandidate[]> {
    const sessionParticipants = await this.sessionService.listParticipants(
      meetingId,
    );
    const dbRows = await this.participantRepo.find({ where: { meetingId } });
    const byId = new Map(dbRows.map((row) => [row.id, row]));
    const connectedIds = await this.connectedParticipantIds(
      meetingId,
      sessionParticipants,
      liveIdentities,
    );

    const candidates: HostSuccessorCandidate[] = [];
    for (const session of sessionParticipants) {
      if (session.participantId === state.activeHostParticipantId) continue;
      const row = byId.get(session.participantId);
      const connected =
        liveIdentities == null
          ? true
          : connectedIds.has(session.participantId);
      candidates.push({
        participantId: session.participantId,
        joinedAt: session.joinedAt || row?.joinedAt?.toISOString() || '',
        connected,
        role: row?.role ?? null,
        userId: row?.userId ?? session.userId ?? null,
        taskioIdentityId: row?.taskioIdentityId ?? null,
        identityType: row?.identityType ?? null,
        identity: session.identity,
        isCoHost: state.coHostParticipantIds.includes(session.participantId),
      });
    }
    return candidates;
  }

  private async connectedParticipantIds(
    meetingId: string,
    sessionParticipants: SessionParticipant[],
    liveIdentities: Set<string> | null,
  ): Promise<Set<string>> {
    const ids = new Set<string>();
    if (!liveIdentities) {
      for (const p of sessionParticipants) ids.add(p.participantId);
      return ids;
    }
    for (const identity of liveIdentities) {
      const participantId = await this.resolveParticipantId(meetingId, identity);
      if (participantId) ids.add(participantId);
    }
    for (const p of sessionParticipants) {
      if (liveIdentities.has(p.identity)) ids.add(p.participantId);
    }
    return ids;
  }

  private async resolveParticipantId(
    meetingId: string,
    identity: string,
  ): Promise<string | null> {
    const parsed = parseLivekitIdentity(identity);
    if (
      (parsed.kind === 'guest' ||
        parsed.kind === 'meet_host' ||
        parsed.kind === 'meet_user') &&
      parsed.participantId &&
      isUuid(parsed.participantId)
    ) {
      return parsed.participantId;
    }
    const device = await this.sessionService.getDeviceByIdentity(
      meetingId,
      identity,
    );
    if (device?.participantId && isUuid(device.participantId)) {
      return device.participantId;
    }
    const roster = await this.sessionService.listParticipants(meetingId);
    const match = roster.find((p) => p.identity === identity);
    if (match?.participantId && isUuid(match.participantId)) {
      return match.participantId;
    }
    if (parsed.userId && isUuid(parsed.userId)) {
      const row = await this.participantRepo.findOne({
        where: { meetingId, userId: parsed.userId },
      });
      return row?.id ?? null;
    }
    return null;
  }

  private async identitiesForParticipant(
    meetingId: string,
    participant: MeetingParticipant,
    sessionParticipants: SessionParticipant[],
  ): Promise<string[]> {
    const identities = new Set<string>();
    for (const p of sessionParticipants) {
      if (p.participantId === participant.id && p.identity) {
        identities.add(p.identity);
      }
    }
    if (participant.userId) {
      const devices = await this.sessionService.getDevicesForUser(
        meetingId,
        participant.userId,
        { pruneStale: false },
      );
      for (const d of devices) {
        if (d.identity) identities.add(d.identity);
      }
    }
    if (!identities.size) {
      if (participant.identityType === 'GUEST') {
        identities.add(`guest-${participant.id}`);
      } else if (participant.userId) {
        identities.add(`u:${participant.userId}`);
      } else if (participant.role === 'host') {
        identities.add(`host-${participant.id}`);
      } else {
        identities.add(`user-${participant.id}`);
      }
    }
    return [...identities];
  }

  private async clearGraceIndex(meetingId: string): Promise<void> {
    this.clearLocalTimer(meetingId);
    await this.redis.del(meetingHostGraceKey(meetingId));
    await this.redis.srem(MEETING_HOST_GRACE_INDEX, meetingId);
  }
}
