import { createHash, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { In, Repository } from 'typeorm';
import {
  MEETING_BREAKOUT_TOPIC,
  MEETING_CONTROL_TYPES,
  deleteLivekitRoom,
  ensureLivekitRoom,
  generateLivekitToken,
  listLivekitParticipants,
  livekitTokenExpiresAtIso,
  pickLivekitConfigFromEnv,
  resolveLivekitTokenTtlSeconds,
  sendLivekitRoomData,
  type LivekitConfig,
} from '@rwptms/shared';
import {
  Meeting,
  MeetingBreakoutAssignment,
  MeetingBreakoutSession,
  MeetingParticipant,
  type MeetingBreakoutAssignmentMode,
} from '../entities';
import { verifyHostSecret } from '../utils/host-secret.util';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';
import {
  isUuid,
  parseLivekitIdentity,
} from '../utils/livekit-identity.util';
import { MeetingHostService } from './meeting-host.service';
import { MeetingSessionService } from './meeting-session.service';
import { RedisService } from './redis.service';
import {
  computeMeetingPublishSources,
  resolveScreenSharePolicy,
} from './meeting-publish-grants';

const MEETING_REFRESH_SECRET_PREFIX = 'meeting:refresh-secret:';
const MIN_ROOMS = 1;
const MAX_ROOMS = 50;
const DEFAULT_WARNING_SEC = 60;

const BREAKOUT_ROOM_RE = /^(rwptms-meeting-.+)-bo-(\d+)$/;

export type BreakoutAccess = {
  meetingId?: string;
  joinToken?: string;
  orgId?: string;
  userId?: string;
  taskioIdentityId?: string;
  hostSecret?: string;
  participantId?: string;
  sessionSecret?: string;
};

export type BreakoutCreateInput = BreakoutAccess & {
  count: number;
  assignmentMode: MeetingBreakoutAssignmentMode;
  durationSec?: number | null;
  warningSec?: number | null;
  assignments?: Array<{ participantId: string; roomIndex: number }>;
};

export type BreakoutMoveInput = BreakoutAccess & {
  participantId: string;
  roomIndex: number;
};

export type BreakoutBroadcastInput = BreakoutAccess & {
  message: string;
};

export function breakoutLivekitRoom(mainRoom: string, roomIndex: number): string {
  return `${mainRoom}-bo-${roomIndex}`;
}

export function parseBreakoutLivekitRoom(
  roomName: string,
): { parentRoom: string; roomIndex: number } | null {
  const match = BREAKOUT_ROOM_RE.exec(roomName);
  if (!match) return null;
  const roomIndex = Number(match[2]);
  if (!Number.isInteger(roomIndex) || roomIndex < 1) return null;
  return { parentRoom: match[1], roomIndex };
}

@Injectable()
export class MeetingBreakoutService {
  private readonly logger = new Logger(MeetingBreakoutService.name);
  private readonly livekit: LivekitConfig;
  private sweeping = false;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    @InjectRepository(MeetingBreakoutSession)
    private readonly sessionRepo: Repository<MeetingBreakoutSession>,
    @InjectRepository(MeetingBreakoutAssignment)
    private readonly assignmentRepo: Repository<MeetingBreakoutAssignment>,
    private readonly hostService: MeetingHostService,
    private readonly sessionService: MeetingSessionService,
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

  async create(input: BreakoutCreateInput): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertMeetingLive(meeting);
    await this.closeIfExpired(meeting);

    const existing = await this.latestSession(meeting.id);
    if (existing?.status === 'open') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Breakout rooms are already open',
      });
    }

    const count = this.parseRoomCount(input.count);
    const assignmentMode = this.parseAssignmentMode(input.assignmentMode);
    const durationSec = this.parseOptionalSeconds(input.durationSec, 'durationSec', 60, 14_400);
    const warningSec = durationSec
      ? this.parseOptionalSeconds(
          input.warningSec ?? DEFAULT_WARNING_SEC,
          'warningSec',
          10,
          600,
        )
      : this.parseOptionalSeconds(input.warningSec, 'warningSec', 10, 600);

    if (warningSec != null && durationSec != null && warningSec >= durationSec) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'warningSec must be less than durationSec',
      });
    }

    let session = existing?.status === 'draft' ? existing : null;
    if (session) {
      session.roomCount = count;
      session.assignmentMode = assignmentMode;
      session.durationSec = durationSec;
      session.warningSec = warningSec;
      session = await this.sessionRepo.save(session);
    } else {
      session = await this.sessionRepo.save(
        this.sessionRepo.create({
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          status: 'draft',
          roomCount: count,
          assignmentMode,
          durationSec,
          warningSec,
          openedAt: null,
          closesAt: null,
          warningSentAt: null,
          closedAt: null,
        }),
      );
    }

    await this.assignmentRepo.delete({ sessionId: session.id });
    if (assignmentMode === 'manual') {
      await this.replaceAssignments(meeting, session, input.assignments ?? []);
    } else {
      await this.autoAssign(meeting, session);
    }

    return this.serializeState(meeting, session, await this.callerParticipant(meeting, input), {
      includeAllTokens: false,
    });
  }

  async get(input: BreakoutAccess): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    const caller = await this.requireParticipant(meeting, input);
    const session = await this.latestSession(meeting.id);
    if (!session || session.status === 'closed') {
      return {
        meetingId: meeting.id,
        status: session?.status ?? null,
        sessionId: session?.id ?? null,
        rooms: [],
        assignment: null,
        token: null,
      };
    }
    return this.serializeState(meeting, session, caller, { includeAllTokens: false });
  }

  async open(input: BreakoutAccess): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertMeetingLive(meeting);
    const session = await this.requireActiveSession(meeting.id, ['draft', 'open']);
    if (session.status === 'open') {
      return this.serializeState(
        meeting,
        session,
        await this.callerParticipant(meeting, input),
        { includeAllTokens: false },
      );
    }

    if (session.assignmentMode === 'auto') {
      await this.assignmentRepo.delete({ sessionId: session.id });
      await this.autoAssign(meeting, session);
    }

    const assignments = await this.assignmentRepo.find({
      where: { sessionId: session.id },
    });
    if (!assignments.length) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Assign at least one participant before opening breakouts',
      });
    }

    const max = meeting.settings?.maxParticipants ?? 200;
    for (let k = 1; k <= session.roomCount; k += 1) {
      await ensureLivekitRoom(
        this.livekit,
        breakoutLivekitRoom(meeting.livekitRoom, k),
        max,
      );
    }

    const now = new Date();
    session.status = 'open';
    session.openedAt = now;
    session.closedAt = null;
    session.warningSentAt = null;
    session.closesAt = session.durationSec
      ? new Date(now.getTime() + session.durationSec * 1000)
      : null;
    await this.sessionRepo.save(session);

    await this.broadcastControl(meeting, session, {
      type: MEETING_CONTROL_TYPES.BREAKOUT_OPENED,
      meetingId: meeting.id,
      sessionId: session.id,
      roomCount: session.roomCount,
      closesAt: session.closesAt?.toISOString() ?? null,
      includeMain: true,
    });

    return this.serializeState(
      meeting,
      session,
      await this.callerParticipant(meeting, input),
      { includeAllTokens: false },
    );
  }

  async move(input: BreakoutMoveInput): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertMeetingLive(meeting);
    const session = await this.requireActiveSession(meeting.id, ['draft', 'open']);
    const participant = await this.participantRepo.findOne({
      where: { id: input.participantId, meetingId: meeting.id },
    });
    if (!participant) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Participant not found',
      });
    }
    const roomIndex = this.parseMoveRoomIndex(input.roomIndex, session.roomCount);
    let assignment = await this.assignmentRepo.findOne({
      where: { sessionId: session.id, participantId: participant.id },
    });
    if (roomIndex === 0) {
      if (assignment) await this.assignmentRepo.delete({ id: assignment.id });
    } else if (assignment) {
      assignment.roomIndex = roomIndex;
      assignment = await this.assignmentRepo.save(assignment);
    } else {
      assignment = await this.assignmentRepo.save(
        this.assignmentRepo.create({
          sessionId: session.id,
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          participantId: participant.id,
          roomIndex,
        }),
      );
    }

    const targetRoom =
      roomIndex === 0
        ? meeting.livekitRoom
        : breakoutLivekitRoom(meeting.livekitRoom, roomIndex);
    await this.broadcastControl(meeting, session, {
      type: MEETING_CONTROL_TYPES.BREAKOUT_ASSIGNED,
      legacyType: MEETING_CONTROL_TYPES.BREAKOUT_MOVED,
      meetingId: meeting.id,
      sessionId: session.id,
      participantId: participant.id,
      roomIndex,
      livekitRoom: targetRoom,
      includeMain: true,
    });

    return {
      meetingId: meeting.id,
      sessionId: session.id,
      participantId: participant.id,
      roomIndex,
      livekitRoom: targetRoom,
    };
  }

  async broadcast(input: BreakoutBroadcastInput): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    this.assertMeetingLive(meeting);
    const session = await this.requireActiveSession(meeting.id, ['open']);
    const message = (input.message ?? '').trim();
    if (!message || message.length > 2000) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Broadcast message is required (max 2000 characters)',
      });
    }

    const rooms = await this.broadcastControl(meeting, session, {
      type: MEETING_CONTROL_TYPES.BREAKOUT_BROADCAST,
      meetingId: meeting.id,
      sessionId: session.id,
      message,
      includeMain: false,
    });

    return {
      meetingId: meeting.id,
      sessionId: session.id,
      rooms,
      message,
    };
  }

  async close(input: BreakoutAccess): Promise<Record<string, unknown>> {
    const meeting = await this.requireModerator(input);
    const session = await this.latestSession(meeting.id);
    if (!session || session.status !== 'open') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Breakout rooms are not open',
      });
    }
    await this.closeSession(meeting, session, 'host');
    return {
      meetingId: meeting.id,
      sessionId: session.id,
      status: 'closed',
      meetingEnded: false,
    };
  }

  async returnToMain(input: BreakoutAccess): Promise<Record<string, unknown>> {
    const meeting = await this.loadMeeting(input);
    this.assertMeetingActive(meeting);
    const participant = await this.requireParticipant(meeting, input);
    const session = await this.latestSession(meeting.id);
    if (
      session?.status === 'open' &&
      meeting.settings?.allowBreakoutReturn === false
    ) {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'Returning to the main room is disabled while breakouts are open',
      });
    }
    if (session?.status === 'open') {
      const assignment = await this.assignmentRepo.findOne({
        where: { sessionId: session.id, participantId: participant.id },
      });
      if (assignment) await this.assignmentRepo.delete({ id: assignment.id });
    }
    const token = await this.mintForParticipant(
      meeting,
      participant,
      meeting.livekitRoom,
    );
    return {
      meetingId: meeting.id,
      participantId: participant.id,
      ...token,
    };
  }

  async assignedRoomIfOpen(
    meeting: Meeting,
    participantId: string,
  ): Promise<string | null> {
    const session = await this.openSession(meeting.id);
    if (!session) return null;
    const assignment = await this.assignmentRepo.findOne({
      where: { sessionId: session.id, participantId },
    });
    if (!assignment) return null;
    return breakoutLivekitRoom(meeting.livekitRoom, assignment.roomIndex);
  }

  async shouldSuppressMainLeave(
    meetingId: string,
    identity: string,
  ): Promise<boolean> {
    const session = await this.openSession(meetingId);
    if (!session) return false;
    const participantId = await this.participantIdFromIdentity(
      meetingId,
      identity,
    );
    if (!participantId) return false;
    const assignment = await this.assignmentRepo.findOne({
      where: { sessionId: session.id, participantId },
    });
    return Boolean(assignment);
  }

  async isOpen(meetingId: string): Promise<boolean> {
    return Boolean(await this.openSession(meetingId));
  }

  /**
   * True when the identity is still connected to the parent room or any
   * open breakout sub-room. Listing failures are treated as still present
   * so a LiveKit blip cannot mark a moved participant as left.
   */
  async isIdentityStillPresent(
    meeting: Meeting,
    identity: string,
  ): Promise<boolean> {
    const rooms = [meeting.livekitRoom];
    const session = await this.openSession(meeting.id);
    if (session) {
      for (let k = 1; k <= session.roomCount; k += 1) {
        rooms.push(breakoutLivekitRoom(meeting.livekitRoom, k));
      }
    }
    try {
      for (const room of rooms) {
        const participants = await listLivekitParticipants(this.livekit, room);
        if (
          participants.some((row) => String(row.identity ?? '') === identity)
        ) {
          return true;
        }
      }
      return false;
    } catch (err) {
      this.logger.warn(
        `Breakout presence check failed for ${meeting.id}: ${(err as Error).message}`,
      );
      return true;
    }
  }

  async closeForMeetingEnd(meeting: Meeting): Promise<void> {
    const session = await this.openSession(meeting.id);
    if (!session) return;
    await this.closeSession(meeting, session, 'meeting_end');
  }

  @Cron('*/5 * * * * *')
  async sweepTimers(): Promise<void> {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const open = await this.sessionRepo.find({ where: { status: 'open' } });
      const now = Date.now();
      for (const session of open) {
        const meeting = await this.meetingRepo.findOne({
          where: { id: session.meetingId },
        });
        if (!meeting || meeting.status !== 'live') {
          if (meeting) await this.closeSession(meeting, session, 'meeting_end');
          continue;
        }
        if (!session.closesAt) continue;
        const closesAt = session.closesAt.getTime();
        const warningSec = session.warningSec ?? DEFAULT_WARNING_SEC;
        if (
          !session.warningSentAt &&
          now >= closesAt - warningSec * 1000 &&
          now < closesAt
        ) {
          session.warningSentAt = new Date();
          await this.sessionRepo.save(session);
          await this.broadcastControl(meeting, session, {
            type: MEETING_CONTROL_TYPES.BREAKOUT_WARNING,
            meetingId: meeting.id,
            sessionId: session.id,
            closesAt: session.closesAt.toISOString(),
            remainingSec: Math.max(0, Math.ceil((closesAt - now) / 1000)),
            includeMain: true,
          });
        }
        if (now >= closesAt) {
          await this.closeSession(meeting, session, 'timer');
        }
      }
    } catch (err) {
      this.logger.warn(
        `Breakout timer sweep failed: ${(err as Error).message}`,
      );
    } finally {
      this.sweeping = false;
    }
  }

  private async closeIfExpired(meeting: Meeting): Promise<void> {
    const session = await this.openSession(meeting.id);
    if (session?.closesAt && session.closesAt.getTime() <= Date.now()) {
      await this.closeSession(meeting, session, 'timer');
    }
  }

  private async closeSession(
    meeting: Meeting,
    session: MeetingBreakoutSession,
    reason: 'host' | 'timer' | 'meeting_end',
  ): Promise<void> {
    if (session.status === 'closed') return;
    const closedAt = new Date();
    const updated = await this.sessionRepo
      .createQueryBuilder()
      .update(MeetingBreakoutSession)
      .set({ status: 'closed', closedAt })
      .where('id = :id AND status IN (:...statuses)', {
        id: session.id,
        statuses: ['open', 'closing', 'draft'],
      })
      .execute();
    if (!updated.affected) return;
    session.status = 'closed';
    session.closedAt = closedAt;

    if (reason !== 'meeting_end') {
      await this.broadcastControl(meeting, session, {
        type: MEETING_CONTROL_TYPES.BREAKOUT_CLOSED,
        meetingId: meeting.id,
        sessionId: session.id,
        reason,
        includeMain: true,
      });
    }

    await this.assignmentRepo.delete({ sessionId: session.id });

    for (let k = 1; k <= session.roomCount; k += 1) {
      try {
        await deleteLivekitRoom(
          this.livekit,
          breakoutLivekitRoom(meeting.livekitRoom, k),
        );
      } catch (err) {
        this.logger.warn(
          `Failed to delete breakout room ${k} for ${meeting.id}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async autoAssign(
    meeting: Meeting,
    session: MeetingBreakoutSession,
  ): Promise<void> {
    const live = await this.sessionService.listParticipants(meeting.id);
    const ids = live.map((p) => p.participantId).filter(Boolean);
    const rows = ids.length
      ? await this.participantRepo.find({
          where: { meetingId: meeting.id, id: In(ids) },
        })
      : await this.participantRepo.find({
          where: { meetingId: meeting.id },
        });
    const assignable = rows.filter(
      (row) =>
        row.role !== 'host' &&
        row.role !== 'co_host' &&
        (ids.length ? ids.includes(row.id) : Boolean(row.joinedAt) && !row.leftAt),
    );
    assignable.sort((a, b) => a.id.localeCompare(b.id));
    const assignments = assignable.map((row, i) =>
      this.assignmentRepo.create({
        sessionId: session.id,
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        participantId: row.id,
        roomIndex: (i % session.roomCount) + 1,
      }),
    );
    if (assignments.length) {
      await this.assignmentRepo.save(assignments);
    }
  }

  private async replaceAssignments(
    meeting: Meeting,
    session: MeetingBreakoutSession,
    assignments: Array<{ participantId: string; roomIndex: number }>,
  ): Promise<void> {
    if (!assignments.length) return;
    const seen = new Set<string>();
    const rows: MeetingBreakoutAssignment[] = [];
    for (const item of assignments) {
      if (!isUuid(item.participantId)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'participantId must be a UUID',
        });
      }
      if (seen.has(item.participantId)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Each participant can be assigned once',
        });
      }
      seen.add(item.participantId);
      const roomIndex = this.parseMoveRoomIndex(item.roomIndex, session.roomCount);
      if (roomIndex === 0) continue;
      const participant = await this.participantRepo.findOne({
        where: { id: item.participantId, meetingId: meeting.id },
      });
      if (!participant) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: `Participant ${item.participantId} not found`,
        });
      }
      rows.push(
        this.assignmentRepo.create({
          sessionId: session.id,
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          participantId: participant.id,
          roomIndex,
        }),
      );
    }
    if (rows.length) await this.assignmentRepo.save(rows);
  }

  private async serializeState(
    meeting: Meeting,
    session: MeetingBreakoutSession,
    caller: MeetingParticipant | null,
    opts: { includeAllTokens: boolean },
  ): Promise<Record<string, unknown>> {
    const assignments = await this.assignmentRepo.find({
      where: { sessionId: session.id },
      order: { roomIndex: 'ASC', participantId: 'ASC' },
    });
    const rooms = Array.from({ length: session.roomCount }, (_, i) => {
      const roomIndex = i + 1;
      return {
        roomIndex,
        livekitRoom: breakoutLivekitRoom(meeting.livekitRoom, roomIndex),
        participantIds: assignments
          .filter((a) => a.roomIndex === roomIndex)
          .map((a) => a.participantId),
      };
    });

    const callerAssignment = caller
      ? assignments.find((a) => a.participantId === caller.id) ?? null
      : null;

    let token: Record<string, unknown> | null = null;
    if (session.status === 'open' && caller && callerAssignment) {
      token = await this.mintForParticipant(
        meeting,
        caller,
        breakoutLivekitRoom(meeting.livekitRoom, callerAssignment.roomIndex),
      );
    }

    const tokens: Array<Record<string, unknown>> = [];
    if (opts.includeAllTokens && session.status === 'open') {
      const participantIds = assignments.map((a) => a.participantId);
      const participants = participantIds.length
        ? await this.participantRepo.find({
            where: { meetingId: meeting.id, id: In(participantIds) },
          })
        : [];
      const byId = new Map(participants.map((p) => [p.id, p]));
      for (const assignment of assignments) {
        const participant = byId.get(assignment.participantId);
        if (!participant) continue;
        const livekitRoom = breakoutLivekitRoom(
          meeting.livekitRoom,
          assignment.roomIndex,
        );
        tokens.push({
          participantId: participant.id,
          roomIndex: assignment.roomIndex,
          ...(await this.mintForParticipant(meeting, participant, livekitRoom)),
        });
      }
    }

    return {
      meetingId: meeting.id,
      sessionId: session.id,
      status: session.status,
      roomCount: session.roomCount,
      assignmentMode: session.assignmentMode,
      durationSec: session.durationSec,
      warningSec: session.warningSec,
      openedAt: session.openedAt?.toISOString() ?? null,
      closesAt: session.closesAt?.toISOString() ?? null,
      warningSentAt: session.warningSentAt?.toISOString() ?? null,
      rooms,
      assignments: assignments.map((a) => ({
        participantId: a.participantId,
        roomIndex: a.roomIndex,
      })),
      assignment: callerAssignment
        ? {
            participantId: callerAssignment.participantId,
            roomIndex: callerAssignment.roomIndex,
            livekitRoom: breakoutLivekitRoom(
              meeting.livekitRoom,
              callerAssignment.roomIndex,
            ),
          }
        : null,
      token,
      ...(opts.includeAllTokens ? { tokens } : {}),
    };
  }

  private async mintForParticipant(
    meeting: Meeting,
    participant: MeetingParticipant,
    roomName: string,
  ): Promise<{
    livekitToken: string;
    livekitWsUrl: string;
    tokenExpiresAt: string;
    identity: string;
    livekitRoom: string;
  }> {
    const identity = await this.resolveIdentity(meeting, participant);
    const moderation = await this.sessionService.getModerationState(meeting.id);
    const activeHost = await this.hostService.isActiveHostParticipant(
      meeting.id,
      participant.id,
    );
    const role = activeHost ? 'host' : participant.role;
    const canPublishSources = computeMeetingPublishSources({
      role,
      allowParticipantsToUnmute: moderation.allowParticipantsToUnmute,
      mutedByHost: moderation.mutedByHost.includes(participant.id),
      screenSharePolicy: resolveScreenSharePolicy(meeting.settings),
    });
    const isHost = role === 'host' || role === 'co_host' || activeHost;
    const ttlSeconds = resolveLivekitTokenTtlSeconds(
      this.config.get<string>('LIVEKIT_TOKEN_TTL'),
    );
    if (roomName !== meeting.livekitRoom) {
      await ensureLivekitRoom(
        this.livekit,
        roomName,
        meeting.settings?.maxParticipants ?? 200,
      );
    }
    const livekitToken = await generateLivekitToken(this.livekit, {
      roomName,
      identity,
      name: participant.displayName || 'Participant',
      ttl: ttlSeconds,
      canPublish: canPublishSources.length > 0,
      canPublishSources,
      metadata: JSON.stringify({
        role,
        participantId: participant.id,
        identityType: participant.identityType,
        ...(participant.userId ? { userId: participant.userId } : {}),
        breakoutRoom: roomName !== meeting.livekitRoom ? roomName : undefined,
      }),
      ...(isHost ? { roomAdmin: true } : {}),
    });
    return {
      livekitToken,
      livekitWsUrl: this.livekit.wsUrl,
      tokenExpiresAt: livekitTokenExpiresAtIso(ttlSeconds),
      identity,
      livekitRoom: roomName,
    };
  }

  private async resolveIdentity(
    meeting: Meeting,
    participant: MeetingParticipant,
  ): Promise<string> {
    const roster = await this.sessionService.listParticipants(meeting.id);
    const live = roster.find((p) => p.participantId === participant.id);
    if (participant.userId) {
      const devices = await this.sessionService.getDevicesForUser(
        meeting.id,
        participant.userId,
      );
      if (devices[0]?.identity) return devices[0].identity;
    }
    if (live?.identity) return live.identity;
    if (participant.identityType === 'GUEST') return `guest-${participant.id}`;
    if (participant.role === 'host') return `host-${participant.id}`;
    if (participant.userId) return `u:${participant.userId}`;
    return `user-${participant.id}`;
  }

  private async broadcastControl(
    meeting: Meeting,
    session: MeetingBreakoutSession,
    payload: Record<string, unknown> & { includeMain: boolean },
  ): Promise<string[]> {
    const { includeMain, ...body } = payload;
    const rooms: string[] = [];
    if (includeMain) rooms.push(meeting.livekitRoom);
    for (let k = 1; k <= session.roomCount; k += 1) {
      rooms.push(breakoutLivekitRoom(meeting.livekitRoom, k));
    }
    for (const room of rooms) {
      try {
        await sendLivekitRoomData(
          this.livekit,
          room,
          body,
          MEETING_BREAKOUT_TOPIC,
        );
      } catch (err) {
        this.logger.warn(
          `Breakout broadcast to ${room} failed: ${(err as Error).message}`,
        );
      }
    }
    return rooms.filter((room) => room !== meeting.livekitRoom);
  }

  private async latestSession(
    meetingId: string,
  ): Promise<MeetingBreakoutSession | null> {
    const rows = await this.sessionRepo.find({
      where: { meetingId },
      order: { createdAt: 'DESC' },
      take: 1,
    });
    return rows[0] ?? null;
  }

  private async openSession(
    meetingId: string,
  ): Promise<MeetingBreakoutSession | null> {
    return this.sessionRepo.findOne({
      where: { meetingId, status: 'open' },
    });
  }

  private async requireActiveSession(
    meetingId: string,
    allowed: Array<MeetingBreakoutSession['status']>,
  ): Promise<MeetingBreakoutSession> {
    const session = await this.latestSession(meetingId);
    if (!session || !allowed.includes(session.status)) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Breakout session not found',
      });
    }
    return session;
  }

  private async requireModerator(access: BreakoutAccess): Promise<Meeting> {
    const meeting = await this.loadMeeting(access);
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

  private async requireParticipant(
    meeting: Meeting,
    access: BreakoutAccess,
  ): Promise<MeetingParticipant> {
    if (access.hostSecret) {
      if (!verifyHostSecret(access.hostSecret, meeting.hostSecretHash)) {
        throw new RpcException({
          code: 'FORBIDDEN',
          message: 'Invalid host secret',
        });
      }
    }
    const participant = await this.callerParticipant(meeting, access);
    if (!participant) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You are not a participant in this meeting',
      });
    }
    return participant;
  }

  private async callerParticipant(
    meeting: Meeting,
    access: BreakoutAccess,
  ): Promise<MeetingParticipant | null> {
    if (access.userId) {
      return this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: access.userId },
      });
    }
    if (access.taskioIdentityId) {
      return this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: access.taskioIdentityId,
        },
      });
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
      return this.participantRepo.findOne({
        where: { id: access.participantId, meetingId: meeting.id },
      });
    }
    if (access.hostSecret) {
      return this.participantRepo.findOne({
        where: { meetingId: meeting.id, role: 'host' },
      });
    }
    return null;
  }

  private async participantIdFromIdentity(
    meetingId: string,
    identity: string,
  ): Promise<string | null> {
    const parsed = parseLivekitIdentity(identity);
    if (
      (parsed.kind === 'guest' ||
        parsed.kind === 'meet_host' ||
        parsed.kind === 'meet_user') &&
      isUuid(parsed.participantId)
    ) {
      return parsed.participantId;
    }
    const device = await this.sessionService.getDeviceByIdentity(
      meetingId,
      identity,
    );
    if (device?.participantId) return device.participantId;
    const userId = parsed.userId;
    if (userId && isUuid(userId)) {
      const row = await this.participantRepo.findOne({
        where: { meetingId, userId },
      });
      return row?.id ?? null;
    }
    const roster = await this.sessionService.listParticipants(meetingId);
    return roster.find((p) => p.identity === identity)?.participantId ?? null;
  }

  private async loadMeeting(access: BreakoutAccess): Promise<Meeting> {
    if (access.joinToken) {
      return resolveMeetingFromJoinToken(this.meetingRepo, access.joinToken, {
        requireJoinable: false,
      });
    }
    if (!access.meetingId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'meetingId is required',
      });
    }
    const meeting = await this.meetingRepo.findOne({
      where: { id: access.meetingId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    if (access.orgId && meeting.organizationId !== access.orgId) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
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

  private assertMeetingLive(meeting: Meeting): void {
    if (meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_NOT_LIVE',
        message: 'Breakout rooms can only be used while the meeting is live',
      });
    }
  }

  private assertMeetingActive(meeting: Meeting): void {
    if (meeting.status !== 'live' && meeting.status !== 'scheduled') {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'This meeting is no longer active',
      });
    }
  }

  private parseRoomCount(count: number): number {
    if (!Number.isInteger(count) || count < MIN_ROOMS || count > MAX_ROOMS) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `count must be an integer between ${MIN_ROOMS} and ${MAX_ROOMS}`,
      });
    }
    return count;
  }

  private parseAssignmentMode(
    mode: MeetingBreakoutAssignmentMode,
  ): MeetingBreakoutAssignmentMode {
    if (mode !== 'manual' && mode !== 'auto') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'assignmentMode must be manual or auto',
      });
    }
    return mode;
  }

  private parseOptionalSeconds(
    value: number | null | undefined,
    field: string,
    min: number,
    max: number,
  ): number | null {
    if (value == null) return null;
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `${field} must be an integer between ${min} and ${max}`,
      });
    }
    return value;
  }

  private parseMoveRoomIndex(roomIndex: number, roomCount: number): number {
    if (!Number.isInteger(roomIndex) || roomIndex < 0 || roomIndex > roomCount) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `roomIndex must be between 0 and ${roomCount}`,
      });
    }
    return roomIndex;
  }
}
