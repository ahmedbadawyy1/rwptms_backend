import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { Brackets, Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { timeout } from 'rxjs/operators';
import { randomUUID } from 'crypto';
import {
  NATS_PATTERNS,
  generateJoinToken,
  generatePasscode,
  hashPasscode,
} from '@rwptms/shared';
import {
  DEFAULT_MAX_PARTICIPANTS,
  INSTANT_MEETING_DURATION_MINUTES,
  type MeetingAccessPolicy,
  type MeetingSettings,
} from '../constants/meeting.enums';
import { Meeting, MeetingParticipant } from '../entities';
import { allocateUniqueMeetingCode } from '../utils/meeting-code.util';
import { MeetingIdentityService, type JoinIdentityContext } from './meeting-identity.service';
import { TaskioIdentityService } from './taskio-identity.service';
import { OrgMeetPolicyService } from './org-meet-policy.service';
import { PersonalMeetOrgService } from './personal-meet-org.service';
import { MeetingService } from './meeting.service';

const NESTED_RPC_TIMEOUT_MS = 3_000;

export interface MeetCreateInstantInput {
  title?: string;
  passcodeEnabled?: boolean;
  waitingRoomEnabled?: boolean;
  muteOnEntry?: boolean;
  joinBeforeHost?: boolean;
  maxParticipants?: number;
  accessPolicy?: Partial<MeetingAccessPolicy>;
}

export interface MeetCreateScheduledInput {
  title?: string;
  startsAt: string;
  endsAt: string;
  timezone?: string;
  passcodeEnabled?: boolean;
  waitingRoomEnabled?: boolean;
  muteOnEntry?: boolean;
  joinBeforeHost?: boolean;
  maxParticipants?: number;
  accessPolicy?: Partial<MeetingAccessPolicy>;
}

export interface MeetJoinInput {
  passcode?: string;
  displayName?: string;
  email?: string;
  callerKey?: string;
}

@Injectable()
export class TaskioMeetService {
  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly taskioIdentityService: TaskioIdentityService,
    private readonly meetingIdentityService: MeetingIdentityService,
    private readonly orgMeetPolicyService: OrgMeetPolicyService,
    private readonly personalMeetOrgService: PersonalMeetOrgService,
    private readonly meetingService: MeetingService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  async getIdentity(identityId: string): Promise<Record<string, unknown>> {
    const identity = await this.taskioIdentityService.getByIdOrThrow(identityId);
    return this.taskioIdentityService.serialize(identity);
  }

  async ensureLocalIdentity(input: {
    workspaceUserId: string;
    email?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  }): Promise<Record<string, unknown>> {
    const identity = await this.taskioIdentityService.ensureLocalForWorkspaceUser(input);
    return this.taskioIdentityService.serialize(identity);
  }

  async upsertOidcIdentity(input: {
    provider: 'GOOGLE' | 'MICROSOFT';
    providerSubject: string;
    email?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  }): Promise<Record<string, unknown>> {
    const identity = await this.meetingIdentityService.upsertFromOidc(input);
    return this.taskioIdentityService.serialize(identity);
  }

  async listMine(
    identityId: string,
    filter?: 'upcoming' | 'past',
  ): Promise<Record<string, unknown>[]> {
    const identity = await this.taskioIdentityService.getByIdOrThrow(identityId);
    const email = identity.email?.trim().toLowerCase() || null;

    const qb = this.meetingRepo
      .createQueryBuilder('m')
      .distinct(true)
      .leftJoin(
        MeetingParticipant,
        'mp',
        'mp.meeting_id = m.id AND mp.taskio_identity_id = :identityId',
        { identityId },
      )
      .where('m.organizer_identity_id = :identityId', { identityId })
      .orWhere(
        new Brackets((w) => {
          w.where('mp.taskio_identity_id = :identityId', { identityId }).andWhere(
            'mp.lifecycle_status IN (:...joinedStates)',
            { joinedStates: ['joined', 'admitted'] },
          );
        }),
      );

    if (email) {
      qb.orWhere(
        new Brackets((w) => {
          w.where(
            `EXISTS (
              SELECT 1 FROM meeting_invitations inv
              WHERE inv.meeting_id = m.id
                AND inv.email = :inviteEmail
                AND inv.status = 'pending'
            )`,
            { inviteEmail: email },
          );
        }),
      );
    }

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

    qb.orderBy('m.starts_at', filter === 'past' ? 'DESC' : 'ASC');
    const meetings = await qb.getMany();
    return Promise.all(
      meetings.map(async (m) => {
        const token = m.joinToken ?? null;
        return this.meetingService.serializeMeetingPublic(m, token);
      }),
    );
  }

  async createInstant(
    identityId: string,
    input: MeetCreateInstantInput,
  ): Promise<Record<string, unknown>> {
    const identity = await this.taskioIdentityService.getByIdOrThrow(identityId);
    const orgId = await this.personalMeetOrgService.ensurePersonalOrgId();
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertInstantAllowed(effective);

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
    const accessPolicy = this.meetingIdentityService.normalizePolicyInput(
      input.accessPolicy,
    );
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
    const orgId8 = orgId.replace(/-/g, '').slice(0, 8);
    const title =
      input.title?.trim() ||
      `${identity.displayName || 'Host'}'s meeting`;

    const meeting = await this.meetingRepo.save(
      this.meetingRepo.create({
        organizationId: orgId,
        hostUserId: identity.workspaceUserId,
        organizerIdentityId: identity.id,
        accessPolicy,
        hostSecretHash: null,
        title,
        description: null,
        startsAt: now,
        endsAt,
        timezone: 'UTC',
        status: 'live',
        kind: 'instant',
        livekitRoom: `rwptms-meeting-${orgId8}-${randomUUID()}`,
        joinToken,
        meetingCode,
        passcodeEnabled,
        passcodeHash: plainPasscode ? hashPasscode(plainPasscode) : null,
        reminderEmailEnabled: false,
        settings,
        linkedTaskIds: [],
      }),
    );

    const hostParticipant = await this.participantRepo.save(
      this.participantRepo.create({
        meetingId: meeting.id,
        participantType: identity.workspaceUserId ? 'internal' : 'external',
        userId: identity.workspaceUserId,
        taskioIdentityId: identity.id,
        identityType: 'TASKIO_USER',
        lifecycleStatus: 'joined',
        email: identity.email,
        displayName: identity.displayName || 'Host',
        avatarUrl: identity.avatarUrl,
        role: 'host',
        joinSource: 'link',
        invitedAt: now,
        joinedAt: now,
      }),
    );

    const joinResult = await this.meetingService.joinLivekitForParticipant(
      meeting,
      hostParticipant,
      { skipWaitingRoom: true },
    );

    return {
      ...joinResult,
      meetingId: meeting.id,
      title: meeting.title,
      joinToken,
      joinUrl: this.meetingService.buildJoinUrl(joinToken),
      meetingCode: meeting.meetingCode,
      passcode: plainPasscode,
      passcodeEnabled: meeting.passcodeEnabled,
      accessPolicy,
      participantId: hostParticipant.id,
    };
  }

  async createScheduled(
    identityId: string,
    input: MeetCreateScheduledInput,
  ): Promise<Record<string, unknown>> {
    const identity = await this.taskioIdentityService.getByIdOrThrow(identityId);
    const startsAt = new Date(input.startsAt);
    const endsAt = new Date(input.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'startsAt and endsAt must be valid dates',
      });
    }
    if (!(endsAt.getTime() > startsAt.getTime())) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'endsAt must be after startsAt',
      });
    }

    const orgId = await this.personalMeetOrgService.ensurePersonalOrgId();
    const effective = await this.orgMeetPolicyService.getEffective(orgId);
    this.orgMeetPolicyService.assertMemberMeetEnabled(effective);
    const passcodeEnabled = this.orgMeetPolicyService.resolvePasscodeEnabledForCreate(
      effective,
      input.passcodeEnabled,
      'scheduled',
    );
    const plainPasscode = passcodeEnabled ? generatePasscode() : null;
    const accessPolicy = this.meetingIdentityService.normalizePolicyInput(
      input.accessPolicy,
    );
    const joinToken = generateJoinToken();
    const meetingCode = await allocateUniqueMeetingCode(this.meetingRepo);
    const settings: MeetingSettings = {
      muteOnEntry: input.muteOnEntry ?? false,
      maxParticipants: input.maxParticipants ?? DEFAULT_MAX_PARTICIPANTS,
      waitingRoomEnabled: this.orgMeetPolicyService.resolveWaitingRoomForCreate(
        effective,
        input.waitingRoomEnabled ?? true,
        'scheduled',
      ),
      locked: false,
      joinBeforeHost: input.joinBeforeHost ?? true,
      screenSharePolicy: 'everyone',
      allowScreenShareTakeover: true,
    };
    const orgId8 = orgId.replace(/-/g, '').slice(0, 8);
    const title =
      input.title?.trim() ||
      `${identity.displayName || 'Host'}'s meeting`;

    const meeting = await this.meetingRepo.save(
      this.meetingRepo.create({
        organizationId: orgId,
        hostUserId: identity.workspaceUserId,
        organizerIdentityId: identity.id,
        accessPolicy,
        hostSecretHash: null,
        title,
        description: null,
        startsAt,
        endsAt,
        timezone: input.timezone?.trim() || 'UTC',
        status: 'scheduled',
        kind: 'scheduled',
        livekitRoom: `rwptms-meeting-${orgId8}-${randomUUID()}`,
        joinToken,
        meetingCode,
        passcodeEnabled,
        passcodeHash: plainPasscode ? hashPasscode(plainPasscode) : null,
        reminderEmailEnabled: false,
        settings,
        linkedTaskIds: [],
      }),
    );

    await this.participantRepo.save(
      this.participantRepo.create({
        meetingId: meeting.id,
        participantType: identity.workspaceUserId ? 'internal' : 'external',
        userId: identity.workspaceUserId,
        taskioIdentityId: identity.id,
        identityType: 'TASKIO_USER',
        lifecycleStatus: 'invited',
        email: identity.email,
        displayName: identity.displayName || 'Host',
        avatarUrl: identity.avatarUrl,
        role: 'host',
        joinSource: 'link',
        invitedAt: new Date(),
      }),
    );

    return {
      meetingId: meeting.id,
      title: meeting.title,
      status: meeting.status,
      joinToken,
      joinUrl: this.meetingService.buildJoinUrl(joinToken),
      meetingCode: meeting.meetingCode,
      passcode: plainPasscode,
      passcodeEnabled: meeting.passcodeEnabled,
      accessPolicy,
      startsAt: meeting.startsAt.toISOString(),
      endsAt: meeting.endsAt.toISOString(),
    };
  }

  async join(
    joinToken: string,
    ctx: JoinIdentityContext,
    input: MeetJoinInput = {},
  ): Promise<Record<string, unknown>> {
    return this.meetingService.joinWithIdentityContext(joinToken, ctx, input);
  }

  async resolveWorkspaceProfile(userId: string): Promise<{
    email: string | null;
    displayName: string | null;
    avatarUrl: string | null;
  }> {
    try {
      const me = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_ME, { userId })
          .pipe(timeout(NESTED_RPC_TIMEOUT_MS)),
      );
      const email = me?.email?.trim() || null;
      const displayName =
        [me?.firstName, me?.lastName].filter(Boolean).join(' ').trim() ||
        email ||
        null;
      const avatarUrl = me?.avatarUrl?.trim() || null;
      return { email, displayName, avatarUrl };
    } catch {
      return { email: null, displayName: null, avatarUrl: null };
    }
  }
}
