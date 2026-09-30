import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { In, IsNull, Not, Repository } from 'typeorm';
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
  removeLivekitParticipant,
  sendLivekitRoomData,
  updateLivekitParticipantMetadata,
  verifyPasscode,
  type LivekitConfig,
} from '@rwptms/shared';

/** Keep nested NATS calls well under the gateway's 8s MEETING_SERVICE RPC budget. */
const NESTED_RPC_TIMEOUT_MS = 3_000;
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
import {
  generateHostSecret,
  hashHostSecret,
  verifyHostSecret,
} from '../utils/host-secret.util';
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
import {
  MAX_DEVICE_SESSIONS_PER_USER,
  additionalLivekitIdentity,
  primaryLivekitIdentity,
  userIdFromLivekitIdentity,
  type MeetingDevicePlatform,
  type MeetingDeviceSession,
} from './meeting-session.service';
import { AttachmentService } from './attachment.service';
import { MeetingRecordingService } from './meeting-recording.service';
import {
  MeetingIdentityService,
  type JoinIdentityContext,
} from './meeting-identity.service';
import { meetingAccessPolicy } from './meeting-access-policy.util';

export type MeetingJoinMode = 'auto' | 'switch' | 'additional';

export interface JoinDeviceInput {
  label?: string;
  platform?: MeetingDevicePlatform;
}

export interface JoinAuthenticatedOptions {
  passcode?: string;
  mode?: MeetingJoinMode;
  device?: JoinDeviceInput;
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
  maxParticipants?: number;
}

export interface HostAccessOpts {
  userId?: string;
  orgId?: string;
  hostSecret?: string;
  taskioIdentityId?: string;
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

  private assertHost(meeting: Meeting, userId: string): void {
    if (!meeting.hostUserId || meeting.hostUserId !== userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
  }

  private assertHostAccess(meeting: Meeting, opts: HostAccessOpts): void {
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
      if (meeting.organizerIdentityId === opts.taskioIdentityId) {
        return;
      }
      const hostParticipant = (meeting.participants ?? []).some(
        (p) =>
          p.role === 'host' && p.taskioIdentityId === opts.taskioIdentityId,
      );
      if (hostParticipant) {
        return;
      }
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    if (opts.userId) {
      this.assertHost(meeting, opts.userId);
      return;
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
    if (opts.hostSecret || opts.taskioIdentityId) {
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
      this.assertHostAccess(meeting, opts);
      return meeting;
    }
    if (!opts.userId || !opts.orgId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can perform this action',
      });
    }
    const meeting = await this.getMeetingOrThrow(meetingId, opts.orgId);
    this.assertHostAccess(meeting, opts);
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

  private assertMeetingNotLocked(meeting: Meeting, userId?: string | null): void {
    if (meeting.settings?.locked && userId !== meeting.hostUserId) {
      throw new RpcException({
        code: 'MEETING_LOCKED',
        message: 'The host has locked this meeting',
      });
    }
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
    this.assertHost(meeting, userId);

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
    this.assertHost(anchor, userId);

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
    this.assertHost(meeting, userId);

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
    this.assertHost(meeting, userId);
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
    this.assertHost(meeting, userId);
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
    },
  ): Promise<{ livekitToken: string; livekitWsUrl: string }> {
    if (!opts?.skipCapacityCheck) {
      const active = await this.sessionService.activePeopleCount(meeting.id);
      const dbActive = await this.countInMeeting(meeting.id);
      const people = Math.max(active, dbActive);
      if (people >= this.maxParticipants(meeting)) {
        throw new RpcException({
          code: 'ROOM_FULL',
          message: 'Meeting has reached maximum participants',
        });
      }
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
      ...(opts?.canPublishSources ? { canPublishSources: opts.canPublishSources } : {}),
      ...(opts?.metadata
        ? { metadata: JSON.stringify(opts.metadata) }
        : {}),
    });

    return { livekitToken: token, livekitWsUrl: this.livekit.wsUrl };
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
    await this.sessionService.pruneStaleDevices(meeting.id);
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
      // Remove secondary identities; primary identity is displaced by reconnect.
      if (old.identity !== primaryLivekitIdentity(userId)) {
        await removeLivekitParticipant(
          this.livekit,
          meeting.livekitRoom,
          old.identity,
        );
      }
    }

    // Also kick legacy bare-userId identity if present
    const legacy = userId;
    if (
      removed.some((d) => d.identity === primaryLivekitIdentity(userId)) ===
        false
    ) {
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
    const meeting = await this.getMeetingOrThrow(meetingId, orgId);
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertMemberMeetEnabled(effective);
    this.assertJoinWindow(meeting);
    this.assertMeetingNotLocked(meeting, userId);

    if (meeting.passcodeEnabled) {
      if (!opts.passcode || !verifyPasscode(opts.passcode, meeting.passcodeHash)) {
        throw new RpcException({
          code: 'INVALID_PASSCODE',
          message: 'Invalid meeting passcode',
        });
      }
    }

    if (
      !skipWaitingRoom &&
      this.waitingRoomEnabled(meeting) &&
      meeting.hostUserId !== userId
    ) {
      const ticketId = randomUUID();
      await this.sessionService.addWaitingTicket(meeting.id, meeting.organizationId, {
        ticketId,
        status: 'waiting',
        displayName: (await this.resolveUserDisplay(userId, orgId)).displayName,
        userId,
        isGuest: false,
        requestedAt: new Date().toISOString(),
        joinContext: { mode, device: opts.device, passcode: opts.passcode },
      });
      await this.notifyWaitingUpdated(meeting);
      return {
        status: 'waiting',
        waitingTicketId: ticketId,
        meetingId: meeting.id,
      };
    }

    await this.sessionService.pruneStaleDevices(meeting.id);
    const existingDevices = await this.sessionService.getDevicesForUser(
      meeting.id,
      userId,
      { pruneStale: false },
    );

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

    const moderation = await this.sessionService.getModerationState(meeting.id);
    const alreadyIn =
      existingDevices.length > 0 || joinMode === 'additional' || joinMode === 'switch';
    const lk = await this.issueLivekitJoin(
      meeting,
      identity,
      profile.displayName,
      {
        canPublishSources: moderation.allowParticipantsToUnmute
          ? undefined
          : ['camera', 'screen_share', 'screen_share_audio'],
        skipCapacityCheck: alreadyIn && existingDevices.length > 0,
        metadata: {
          participantId: participant.id,
          sessionId,
          userId,
          deviceLabel,
          joinMode,
          role,
        },
      },
    );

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

    const devices = await this.sessionService.getDevicesForUser(
      meeting.id,
      userId,
      { pruneStale: false },
    );

    const mediaDefaults =
      joinMode === 'additional'
        ? { microphone: false, camera: false, speaker: false }
        : { microphone: true, camera: true, speaker: true };

    return {
      ...lk,
      meetingId: meeting.id,
      meeting: this.serializeMeeting(meeting),
      participantId: participant.id,
      sessionId,
      joinMode: joinMode === 'first' ? 'switch' : joinMode,
      mediaDefaults,
      devices: devices.map((d) => this.serializeDeviceSession(d)),
      displacedSessionIds,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
    };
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
    return { success: true };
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
      return { success: true, leftMeeting: true };
    }

    // Promote another session to primary if needed
    const remaining = await this.sessionService.getDevicesForUser(
      meetingId,
      userId,
      { pruneStale: false },
    );
    if (remaining.length && !remaining.some((d) => d.role === 'primary')) {
      const next = remaining[0];
      next.role = 'primary';
      next.identity = primaryLivekitIdentity(userId);
      next.lastSeenAt = new Date().toISOString();
      await this.sessionService.upsertDeviceSession(
        meetingId,
        meeting.organizationId,
        next,
      );
    }

    return { success: true, leftMeeting: false };
  }

  /**
   * LiveKit webhook: a single device identity left.
   * Returns whether the person fully left the meeting.
   */
  async onLivekitIdentityLeft(
    meetingId: string,
    identity: string,
  ): Promise<{ personLeft: boolean }> {
    if (identity.startsWith('guest-')) {
      const participantId = identity.slice('guest-'.length);
      await this.participantRepo
        .createQueryBuilder()
        .update()
        .set({ leftAt: new Date() })
        .where(
          'meeting_id = :mid AND id = :pid AND left_at IS NULL',
          { mid: meetingId, pid: participantId },
        )
        .execute();
      await this.sessionService.removeParticipant(meetingId, participantId);
      await this.promoteSuccessorIfHostLeft(meetingId, identity);
      return { personLeft: true };
    }

    const device = await this.sessionService.getDeviceByIdentity(
      meetingId,
      identity,
    );
    if (device) {
      const { remainingForUser } = await this.sessionService.removeDeviceSession(
        meetingId,
        device.sessionId,
      );
      if (remainingForUser === 0) {
        await this.participantRepo
          .createQueryBuilder()
          .update()
          .set({ leftAt: new Date() })
          .where(
            'meeting_id = :mid AND user_id = :uid AND left_at IS NULL',
            { mid: meetingId, uid: device.userId },
          )
          .execute();
        await this.sessionService.removeParticipant(meetingId, device.userId);
        await this.promoteSuccessorIfHostLeft(meetingId, identity);
        return { personLeft: true };
      }
      return { personLeft: false };
    }

    // Legacy identity = bare userId or primary u:{userId} with no device row
    const userId = userIdFromLivekitIdentity(identity) ?? identity;
    const devices = await this.sessionService.getDevicesForUser(
      meetingId,
      userId,
      { pruneStale: false },
    );
    if (devices.length > 0) {
      // Primary reconnect/displace — ignore if other devices still listed;
      // prune matching primary identities only.
      const primary = devices.find(
        (d) =>
          d.identity === identity ||
          d.identity === primaryLivekitIdentity(userId),
      );
      if (primary && devices.length > 1) {
        await this.sessionService.removeDeviceSession(
          meetingId,
          primary.sessionId,
        );
        return { personLeft: false };
      }
    }

    await this.participantRepo
      .createQueryBuilder()
      .update()
      .set({ leftAt: new Date() })
      .where(
        'meeting_id = :mid AND user_id = :uid AND left_at IS NULL',
        { mid: meetingId, uid: userId },
      )
      .execute();
    await this.sessionService.removeParticipant(meetingId, userId);
    await this.sessionService.removeDevicesForUser(meetingId, userId);
    await this.promoteSuccessorIfHostLeft(meetingId, identity);
    return { personLeft: true };
  }

  /**
   * When the current host disconnects and others are still in the room,
   * the earliest remaining participant becomes host and receives a new hostSecret.
   */
  private async promoteSuccessorIfHostLeft(
    meetingId: string,
    leftIdentity: string,
  ): Promise<void> {
    const meeting = await this.meetingRepo.findOne({ where: { id: meetingId } });
    if (!meeting || meeting.status !== 'live') return;

    const leftId = leftIdentity.startsWith('host-')
      ? leftIdentity.slice('host-'.length)
      : leftIdentity.startsWith('guest-')
        ? leftIdentity.slice('guest-'.length)
        : null;
    let wasHost = leftIdentity.startsWith('host-');
    if (leftId) {
      const leftRow = await this.participantRepo.findOne({
        where: { id: leftId, meetingId },
      });
      if (leftRow?.role === 'host') wasHost = true;
    }
    if (!wasHost) return;

    const remaining = await this.sessionService.listParticipants(meetingId);
    if (!remaining.length) return;
    if (remaining.some((p) => p.identity.startsWith('host-'))) return;

    const next = [...remaining].sort((a, b) =>
      a.joinedAt.localeCompare(b.joinedAt),
    )[0];
    if (!next?.identity) return;

    const nextRow = await this.participantRepo.findOne({
      where: { id: next.participantId, meetingId },
    });
    if (!nextRow) return;

    await this.participantRepo.update(
      { meetingId, role: 'host' },
      { role: 'attendee' },
    );
    nextRow.role = 'host';
    await this.participantRepo.save(nextRow);

    const hostSecret = generateHostSecret();
    meeting.hostSecretHash = hashHostSecret(hostSecret);
    await this.meetingRepo.save(meeting);

    const metadata = JSON.stringify({
      role: 'host',
      participantId: next.participantId,
    });
    try {
      await updateLivekitParticipantMetadata(
        this.livekit,
        meeting.livekitRoom,
        next.identity,
        metadata,
      );
    } catch {
      /* metadata is best-effort; data message still carries the role */
    }
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        {
          type: 'host_promoted',
          hostSecret,
          identity: next.identity,
          displayName: next.displayName,
          participantId: next.participantId,
        },
        'meeting.control',
        [next.identity],
      );
    } catch {
      /* new host can still see the crown via host_changed */
    }
    try {
      await sendLivekitRoomData(this.livekit, meeting.livekitRoom, {
        type: 'host_changed',
        identity: next.identity,
        displayName: next.displayName,
      });
    } catch {
      /* non-fatal */
    }
  }

  async end(
    meetingId: string,
    userId: string | undefined,
    orgId: string | undefined,
    hostSecret?: string,
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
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
    input: { passcode?: string; displayName?: string; email?: string } = {},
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
    this.assertMeetingNotLocked(meeting, null);

    const passcodeRequired =
      meeting.passcodeEnabled ||
      !effective.allowOpenLinksWithoutPasscode.enabled;
    if (passcodeRequired) {
      if (
        !input.passcode ||
        !verifyPasscode(input.passcode, meeting.passcodeHash)
      ) {
        throw new RpcException({
          code: 'INVALID_PASSCODE',
          message: 'Invalid meeting passcode',
        });
      }
    }

    let joinCtx = ctx;
    if (ctx.kind === 'guest') {
      joinCtx = {
        kind: 'guest',
        displayName: input.displayName?.trim() || ctx.displayName || 'Guest',
        email: input.email?.trim().toLowerCase() || ctx.email,
      };
    }

    const participant = await this.meetingIdentityService.findOrCreateParticipant(
      meeting,
      joinCtx,
    );

    const useWaiting =
      !skipWaitingRoom &&
      this.meetingIdentityService.shouldUseWaitingRoom(meeting, participant);

    if (useWaiting) {
      const ticketId = randomUUID();
      const displayName = participant.displayName || 'Guest';
      await this.sessionService.addWaitingTicket(meeting.id, meeting.organizationId, {
        ticketId,
        status: 'waiting',
        displayName,
        email: participant.email,
        isGuest: participant.identityType === 'GUEST',
        requestedAt: new Date().toISOString(),
        joinContext: {
          identityContext: joinCtx,
          passcode: input.passcode,
        },
      });
      participant.lifecycleStatus = 'waiting';
      await this.participantRepo.save(participant);
      await this.notifyWaitingUpdated(meeting);
      return {
        status: 'waiting',
        waitingTicketId: ticketId,
        meetingId: meeting.id,
        participantId: participant.id,
        identityType: participant.identityType,
      };
    }

    participant.lifecycleStatus = 'joined';
    participant.joinedAt = new Date();
    participant.leftAt = null;
    await this.participantRepo.save(participant);

    return this.joinLivekitForParticipant(meeting, participant, {
      skipWaitingRoom: true,
    });
  }

  async joinLivekitForParticipant(
    meeting: Meeting,
    participant: MeetingParticipant,
    _opts?: { skipWaitingRoom?: boolean },
  ): Promise<Record<string, unknown>> {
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
        canPublishSources: moderation.allowParticipantsToUnmute
          ? undefined
          : ['camera', 'screen_share', 'screen_share_audio'],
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
    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      organizationId: meeting.organizationId,
      identityType: participant.identityType,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
    };
  }

  async guestJoin(
    joinToken: string,
    body: { displayName: string; email?: string; passcode?: string },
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
    const { occurrence: meeting } = await this.resolveOccurrenceForJoinToken(
      joinToken,
      { requireJoinable: true },
    );
    this.assertHostAccess(meeting, { hostSecret: body.hostSecret });
    this.assertJoinWindow(meeting);

    const displayName = body.displayName?.trim() || 'Host';
    let participant = await this.participantRepo.findOne({
      where: { meetingId: meeting.id, role: 'host' },
    });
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

    const moderation = await this.sessionService.getModerationState(meeting.id);
    const lk = await this.issueLivekitJoin(
      meeting,
      `host-${participant.id}`,
      displayName,
      {
        skipCapacityCheck: true,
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
    return {
      ...lk,
      meetingId: meeting.id,
      participantId: participant.id,
      organizationId: meeting.organizationId,
      title: meeting.title,
      meetingCode: meeting.meetingCode,
      joinToken: meeting.joinToken,
      joinUrl: meeting.joinToken ? this.buildJoinUrl(meeting.joinToken) : null,
      recording: (await this.sessionService.get(meeting.id))?.recording ?? null,
      moderation,
      hostSecret: body.hostSecret,
    };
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
    body: { displayName: string; email?: string; passcode?: string },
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
  ): Promise<{ waiting: unknown[] }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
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
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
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
  ): Promise<{ success: boolean }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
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
  ): Promise<{ admitted: number }> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
      taskioIdentityId,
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
    if (ticket.status === 'waiting') {
      return { status: 'waiting' };
    }
    if (ticket.status === 'denied') {
      return { status: 'denied' };
    }
    if (ticket.isGuest) {
      const ctx = ticket.joinContext as {
        displayName?: string;
        email?: string;
        passcode?: string;
        identityContext?: JoinIdentityContext;
      };
      if (ctx.identityContext) {
        return {
          status: 'admitted',
          ...(await this.joinWithIdentityContext(
            meeting.joinToken!,
            ctx.identityContext,
            { passcode: ctx.passcode },
            true,
          )),
        };
      }
      return {
        status: 'admitted',
        ...(await this.guestJoin(
          meeting.joinToken!,
          {
            displayName: ctx.displayName ?? ticket.displayName,
            email: ctx.email ?? ticket.email ?? undefined,
            passcode: ctx.passcode,
          },
          true,
        )),
      };
    }
    const ctx = ticket.joinContext as {
      mode?: MeetingJoinMode;
      device?: JoinDeviceInput;
      passcode?: string;
    };
    if (!ticket.userId) {
      throw new RpcException({ code: 'INVALID_STATE', message: 'Invalid waiting ticket' });
    }
    return {
      status: 'admitted',
      ...(await this.joinAuthenticated(
        meeting.id,
        ticket.userId,
        meeting.organizationId,
        {
          mode: ctx.mode ?? 'auto',
          device: ctx.device,
          passcode: ctx.passcode,
        },
        true,
      )),
    };
  }

  async lockMeeting(
    meetingId: string,
    userId?: string,
    orgId?: string,
    hostSecret?: string,
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
    });
    meeting.settings = { ...meeting.settings, locked: true };
    await this.meetingRepo.save(meeting);
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        { type: 'meeting.room_locked', meetingId: meeting.id, locked: true },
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
  ): Promise<Record<string, unknown>> {
    const meeting = await this.getMeetingForHostAccess(meetingId, {
      userId,
      orgId,
      hostSecret,
    });
    meeting.settings = { ...meeting.settings, locked: false };
    await this.meetingRepo.save(meeting);
    try {
      await sendLivekitRoomData(
        this.livekit,
        meeting.livekitRoom,
        { type: 'meeting.room_locked', meetingId: meeting.id, locked: false },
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
