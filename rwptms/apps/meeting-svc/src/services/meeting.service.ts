import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { IsNull, Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { randomUUID } from 'crypto';
import {
  NATS_PATTERNS,
  deleteLivekitRoom,
  ensureLivekitRoom,
  generateJoinToken,
  generateLivekitToken,
  generatePasscode,
  hashPasscode,
  pickLivekitConfigFromEnv,
  verifyPasscode,
  type LivekitConfig,
} from '@rwptms/shared';

/** Keep nested NATS calls well under the gateway's 8s MEETING_SERVICE RPC budget. */
const NESTED_RPC_TIMEOUT_MS = 3_000;
import { Meeting, MeetingParticipant } from '../entities';
import {
  DEFAULT_MAX_PARTICIPANTS,
  JOIN_WINDOW_MINUTES_BEFORE,
  type MeetingSettings,
} from '../constants/meeting.enums';
import { MeetingSessionService } from './meeting-session.service';
import { AttachmentService } from './attachment.service';
import { MeetingRecordingService } from './meeting-recording.service';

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
}

export interface MeetingEventContext {
  joinUrl: string;
  passcode?: string | null;
  hostName: string;
  orgName: string;
}

@Injectable()
export class MeetingService {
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

  private assertHost(meeting: Meeting, userId: string): void {
    if (meeting.hostUserId !== userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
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
    const windowStart =
      meeting.startsAt.getTime() - JOIN_WINDOW_MINUTES_BEFORE * 60_000;
    const windowEnd = meeting.endsAt.getTime();
    if (now < windowStart) {
      throw new RpcException({
        code: 'TOO_EARLY',
        message: `Meeting opens ${JOIN_WINDOW_MINUTES_BEFORE} minutes before start`,
      });
    }
    if (now > windowEnd && meeting.status !== 'live') {
      throw new RpcException({
        code: 'MEETING_ENDED',
        message: 'Meeting has ended',
      });
    }
  }

  private async countInMeeting(meetingId: string): Promise<number> {
    return this.participantRepo
      .createQueryBuilder('p')
      .where('p.meeting_id = :meetingId', { meetingId })
      .andWhere('p.joined_at IS NOT NULL')
      .andWhere('p.left_at IS NULL')
      .getCount();
  }

  private async resolveOrgName(orgId: string, userId: string): Promise<string> {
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

  private async resolveUserDisplay(
    userId: string,
    orgId: string,
  ): Promise<{ displayName: string; email: string }> {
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
      return { displayName, email: u.email ?? '' };
    } catch {
      return { displayName: 'User', email: '' };
    }
  }

  private async resolveEventContext(
    meeting: Meeting,
    passcode?: string | null,
  ): Promise<MeetingEventContext> {
    const host = await this.resolveUserDisplay(
      meeting.hostUserId,
      meeting.organizationId,
    );
    const orgName = await this.resolveOrgName(
      meeting.organizationId,
      meeting.hostUserId,
    );
    return {
      joinUrl: this.buildJoinUrl(meeting.joinToken),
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
    extra?: { isLiveNow?: boolean; action?: string },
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
    });
  }

  private serializeMeeting(
    meeting: Meeting,
    passcode?: string | null,
  ): Record<string, unknown> {
    return {
      id: meeting.id,
      organizationId: meeting.organizationId,
      hostUserId: meeting.hostUserId,
      title: meeting.title,
      description: meeting.description,
      startsAt: meeting.startsAt.toISOString(),
      endsAt: meeting.endsAt.toISOString(),
      timezone: meeting.timezone,
      status: meeting.status,
      livekitRoom: meeting.livekitRoom,
      joinToken: meeting.joinToken,
      joinUrl: this.buildJoinUrl(meeting.joinToken),
      passcode: meeting.passcodeEnabled ? (passcode ?? null) : null,
      passcodeEnabled: meeting.passcodeEnabled,
      reminderEmail15MinBefore: meeting.reminderEmailEnabled,
      settings: meeting.settings,
      linkedTaskIds: meeting.linkedTaskIds ?? [],
      recordingUrl: meeting.recordingUrl ?? null,
      recordingDurationSec: meeting.recordingDurationSec ?? null,
      whiteboardId: meeting.whiteboardId ?? null,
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
    const estimatedHours = Math.max(0, (endsAt.getTime() - startsAt.getTime()) / 3_600_000);

    try {
      const quota = await firstValueFrom(
        this.billingClient
          .send(NATS_PATTERNS.BILLING.CHECK_QUOTA, {
            orgId,
            metric: 'collab.meetings.hours',
            delta: estimatedHours,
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

    const passcodeEnabled = input.passcodeEnabled ?? true;
    const plainPasscode = passcodeEnabled ? generatePasscode() : null;
    const orgId8 = orgId.replace(/-/g, '').slice(0, 8);
    const livekitRoom = `rwptms-meeting-${orgId8}-${randomUUID()}`;

    const meeting = await this.meetingRepo.save(
      this.meetingRepo.create({
        organizationId: orgId,
        hostUserId: userId,
        title: input.title.trim(),
        description: input.description?.trim() ?? null,
        startsAt: new Date(input.startsAt),
        endsAt: new Date(input.endsAt),
        timezone: input.timezone ?? 'UTC',
        status: 'scheduled',
        livekitRoom,
        joinToken: generateJoinToken(),
        passcodeEnabled,
        passcodeHash: plainPasscode ? hashPasscode(plainPasscode) : null,
        reminderEmailEnabled: input.reminderEmail15MinBefore ?? false,
        settings: {
          muteOnEntry: input.settings?.muteOnEntry ?? false,
          maxParticipants:
            input.settings?.maxParticipants ?? DEFAULT_MAX_PARTICIPANTS,
        },
        linkedTaskIds:
          input.linkedTaskIds?.filter((id) => id && id.trim().length > 0) ?? [],
        recordingUrl: input.recordingUrl?.trim() ?? null,
        recordingDurationSec:
          input.recordingDurationSec != null
            ? Math.max(0, Math.floor(input.recordingDurationSec))
            : null,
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
      );
    }

    const full = await this.getMeetingOrThrow(meeting.id, orgId);
    return this.serializeMeeting(full, plainPasscode);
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
    return meetings.map((m) => this.serializeMeeting(m));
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
    return this.serializeMeeting(meeting);
  }

  async update(
    meetingId: string,
    userId: string,
    orgId: string,
    input: UpdateMeetingInput,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);

    if (meeting.status === 'ended' || meeting.status === 'cancelled') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Cannot update a ended or cancelled meeting',
      });
    }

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
      where: { meetingId, joinSource: 'invited' },
    });
    for (const p of invited) {
      if (p.email) {
        this.emitMeetingEvent('meeting.updated', meeting, p, ctx, {
          action: 'updated',
        });
      }
    }

    const full = await this.getMeetingOrThrow(meetingId, orgId);
    return this.serializeMeeting(full, newPasscode);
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
    return this.serializeMeeting(full);
  }

  async cancel(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);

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
    this.assertHost(meeting, userId);
    if (meeting.status !== 'scheduled' && meeting.status !== 'live') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: 'Cannot add participants to this meeting',
      });
    }
    await this.addParticipantsInternal(meetingId, userId, orgId, payload, null);
    const full = await this.getMeetingOrThrow(meetingId, orgId);
    return this.serializeMeeting(full);
  }

  private async addParticipantsInternal(
    meetingId: string,
    inviterId: string,
    orgId: string,
    payload: { userIds?: string[]; emails?: string[] },
    passcodeForInvite: string | null,
  ): Promise<void> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const ctx = await this.resolveEventContext(meeting, passcodeForInvite);
    const now = new Date();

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
      this.emitMeetingEvent('meeting.invited', meeting, row, ctx);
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
      this.emitMeetingEvent('meeting.invited', meeting, row, ctx);
    }
  }

  async removeParticipant(
    meetingId: string,
    userId: string,
    orgId: string,
    participantId: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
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
    return { success: true };
  }

  async regeneratePasscode(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ passcode: string }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    const plain = generatePasscode();
    meeting.passcodeEnabled = true;
    meeting.passcodeHash = hashPasscode(plain);
    await this.meetingRepo.save(meeting);
    return { passcode: plain };
  }

  private async issueLivekitJoin(
    meeting: Meeting,
    identity: string,
    displayName: string,
    canPublishSources?: string[],
  ): Promise<{ livekitToken: string; livekitWsUrl: string }> {
    const active = await this.countInMeeting(meeting.id);
    if (active >= this.maxParticipants(meeting)) {
      throw new RpcException({
        code: 'ROOM_FULL',
        message: 'Meeting has reached maximum participants',
      });
    }

    try {
      await ensureLivekitRoom(
        this.livekit,
        meeting.livekitRoom,
        this.maxParticipants(meeting),
      );
    } catch (err) {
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
      throw err;
    }

    if (meeting.status === 'scheduled') {
      meeting.status = 'live';
      await this.meetingRepo.save(meeting);
    }

    const token = await generateLivekitToken(this.livekit, {
      roomName: meeting.livekitRoom,
      identity,
      name: displayName,
      ...(canPublishSources ? { canPublishSources } : {}),
    });

    return { livekitToken: token, livekitWsUrl: this.livekit.wsUrl };
  }

  async joinAuthenticated(
    meetingId: string,
    userId: string,
    orgId: string,
    passcode?: string,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertJoinWindow(meeting);

    if (meeting.passcodeEnabled) {
      if (!passcode || !verifyPasscode(passcode, meeting.passcodeHash)) {
        throw new RpcException({
          code: 'INVALID_PASSCODE',
          message: 'Invalid meeting passcode',
        });
      }
    }

    const profile = await this.resolveUserDisplay(userId, orgId);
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

    const moderation = await this.sessionService.getModerationState(meeting.id);
    const lk = await this.issueLivekitJoin(
      meeting,
      userId,
      profile.displayName,
      moderation.allowParticipantsToUnmute
        ? undefined
        : ['camera', 'screen_share', 'screen_share_audio'],
    );
    await this.sessionService.addParticipant(
      meeting.id,
      meeting.organizationId,
      {
        participantId: participant.id,
        userId,
        displayName: profile.displayName,
        identity: userId,
        joinedAt: new Date().toISOString(),
      },
    );
    return {
      ...lk,
      meeting: this.serializeMeeting(meeting),
      participantId: participant.id,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
    };
  }

  async leave(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ success: boolean }> {
    await this.getMeetingOrThrow(meetingId, orgId);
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
    return { success: true };
  }

  async end(
    meetingId: string,
    userId: string,
    orgId: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    this.assertHost(meeting, userId);
    return this.finalizeEnd(meeting, userId);
  }

  /** System/webhook-triggered end (no host check). */
  async endAsSystem(meetingId: string): Promise<{ success: boolean }> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting || meeting.status !== 'live') {
      return { success: false };
    }
    return this.finalizeEnd(meeting, meeting.hostUserId);
  }

  private async finalizeEnd(
    meeting: Meeting,
    actorUserId: string,
  ): Promise<{ success: boolean }> {
    await this.meetingRecordingService.stopActiveForMeeting(
      meeting.id,
      meeting.organizationId,
      actorUserId,
    );
    meeting.status = 'ended';
    meeting.endedAt = new Date();
    await this.meetingRepo.save(meeting);
    await deleteLivekitRoom(this.livekit, meeting.livekitRoom);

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
    const meeting = await this.meetingRepo.findOne({ where: { joinToken } });
    if (!meeting || meeting.status === 'cancelled') {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting not found',
      });
    }
    const host = await this.resolveUserDisplay(
      meeting.hostUserId,
      meeting.organizationId,
    );
    return {
      title: meeting.title,
      hostName: host.displayName,
      startsAt: meeting.startsAt.toISOString(),
      endsAt: meeting.endsAt.toISOString(),
      timezone: meeting.timezone,
      status: meeting.status,
      passcodeEnabled: meeting.passcodeEnabled,
    };
  }

  async guestJoin(
    joinToken: string,
    body: { displayName: string; email?: string; passcode?: string },
  ): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({ where: { joinToken } });
    if (!meeting) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Meeting not found',
      });
    }
    this.assertJoinWindow(meeting);

    if (meeting.passcodeEnabled) {
      if (!body.passcode || !verifyPasscode(body.passcode, meeting.passcodeHash)) {
        throw new RpcException({
          code: 'INVALID_PASSCODE',
          message: 'Invalid meeting passcode',
        });
      }
    }

    const displayName = body.displayName?.trim() || 'Guest';
    const email = body.email?.trim().toLowerCase() || null;

    let participant = email
      ? await this.participantRepo.findOne({ where: { meetingId: meeting.id, email } })
      : null;

    if (!participant) {
      participant = await this.participantRepo.save(
        this.participantRepo.create({
          meetingId: meeting.id,
          participantType: 'external',
          userId: null,
          email,
          displayName,
          role: 'attendee',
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

    const moderation = await this.sessionService.getModerationState(meeting.id);
    const lk = await this.issueLivekitJoin(
      meeting,
      `guest-${participant.id}`,
      displayName,
      moderation.allowParticipantsToUnmute
        ? undefined
        : ['camera', 'screen_share', 'screen_share_audio'],
    );
    await this.sessionService.addParticipant(
      meeting.id,
      meeting.organizationId,
      {
        participantId: participant.id,
        userId: null,
        displayName,
        identity: `guest-${participant.id}`,
        joinedAt: new Date().toISOString(),
      },
    );
    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      organizationId: meeting.organizationId,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
    };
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
      return { allowed: Boolean(result?.allowed) };
    } catch {
      return { allowed: false };
    }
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
