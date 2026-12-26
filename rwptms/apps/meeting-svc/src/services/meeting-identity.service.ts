import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import type {
  MeetingAccessPolicy,
  ParticipantIdentityType,
  TaskioIdentityProvider,
} from '../constants/meeting.enums';
import { DEFAULT_MEET_ACCESS_POLICY } from '../constants/meeting.enums';
import { Meeting, MeetingInvitation, MeetingParticipant, TaskioIdentity } from '../entities';
import { TaskioIdentityService } from './taskio-identity.service';
import {
  assertGuestJoinAllowed,
  assertTaskioIdentityRequired,
  meetingAccessPolicy,
  normalizeAccessPolicy,
  waitingRequiredByPolicy,
} from './meeting-access-policy.util';
import { randomBytes } from 'crypto';

export type JoinIdentityContext =
  | {
      kind: 'taskio_user';
      identity: TaskioIdentity;
    }
  | {
      kind: 'external';
      provider: TaskioIdentityProvider;
      providerSubject: string;
      email?: string | null;
      displayName: string;
      avatarUrl?: string | null;
    }
  | {
      kind: 'guest';
      displayName: string;
      email?: string | null;
    };

@Injectable()
export class MeetingIdentityService {
  constructor(
    private readonly taskioIdentityService: TaskioIdentityService,
    @InjectRepository(MeetingInvitation)
    private readonly invitationRepo: Repository<MeetingInvitation>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
  ) {}

  defaultPolicy(): MeetingAccessPolicy {
    return { ...DEFAULT_MEET_ACCESS_POLICY };
  }

  resolvePolicy(meeting: Meeting): MeetingAccessPolicy {
    return meetingAccessPolicy(meeting);
  }

  async assertJoinAllowed(
    meeting: Meeting,
    ctx: JoinIdentityContext,
    invitedEmail?: string | null,
  ): Promise<void> {
    const policy = meetingAccessPolicy(meeting);
    if (ctx.kind === 'taskio_user') {
      if (policy.mode === 'invited_only') {
        await this.assertInvited(meeting, ctx.identity.email, invitedEmail);
      }
      return;
    }
    if (ctx.kind === 'external') {
      if (!policy.allowExternalWithoutAccount) {
        throw new RpcException({
          code: 'MEET_ACCESS_DENIED',
          message: 'Create a Taskio Meet account to join this meeting',
        });
      }
      assertGuestJoinAllowed(policy);
      return;
    }
    assertGuestJoinAllowed(policy);
    assertTaskioIdentityRequired(policy, false);
  }

  private async assertInvited(
    meeting: Meeting,
    identityEmail?: string | null,
    explicitEmail?: string | null,
  ): Promise<void> {
    const email = (explicitEmail || identityEmail || '').trim().toLowerCase();
    if (!email) {
      throw new RpcException({
        code: 'MEET_ACCESS_DENIED',
        message: 'Invitation required',
      });
    }
    const invite = await this.invitationRepo.findOne({
      where: { meetingId: meeting.id, email, status: 'pending' },
    });
    if (!invite) {
      throw new RpcException({
        code: 'MEET_ACCESS_DENIED',
        message: 'You are not invited to this meeting',
      });
    }
  }

  async findOrCreateParticipant(
    meeting: Meeting,
    ctx: JoinIdentityContext,
    guestDeviceHash?: string | null,
  ): Promise<MeetingParticipant> {
    await this.assertJoinAllowed(meeting, ctx);

    if (ctx.kind === 'taskio_user') {
      const existing = await this.participantRepo.findOne({
        where: {
          meetingId: meeting.id,
          taskioIdentityId: ctx.identity.id,
        },
      });
      if (existing) {
        existing.identityType = 'TASKIO_USER';
        existing.displayName =
          ctx.identity.displayName || existing.displayName;
        existing.email = ctx.identity.email || existing.email;
        existing.avatarUrl = ctx.identity.avatarUrl || existing.avatarUrl;
        existing.userId = ctx.identity.workspaceUserId ?? existing.userId;
        return this.participantRepo.save(existing);
      }
      return this.participantRepo.save(
        this.participantRepo.create({
          meetingId: meeting.id,
          participantType: ctx.identity.workspaceUserId ? 'internal' : 'external',
          userId: ctx.identity.workspaceUserId,
          taskioIdentityId: ctx.identity.id,
          identityType: 'TASKIO_USER',
          lifecycleStatus: 'joined',
          email: ctx.identity.email,
          displayName: ctx.identity.displayName || 'Participant',
          avatarUrl: ctx.identity.avatarUrl,
          role: 'attendee',
          joinSource: 'link',
          invitedAt: new Date(),
        }),
      );
    }

    if (ctx.kind === 'external') {
      return this.participantRepo.save(
        this.participantRepo.create({
          meetingId: meeting.id,
          participantType: 'external',
          userId: null,
          taskioIdentityId: null,
          identityType: 'EXTERNAL_AUTHENTICATED',
          lifecycleStatus: 'waiting',
          externalProvider: ctx.provider,
          externalSubjectId: ctx.providerSubject,
          email: ctx.email ?? null,
          displayName: ctx.displayName,
          avatarUrl: ctx.avatarUrl ?? null,
          role: 'attendee',
          joinSource: 'link',
          invitedAt: new Date(),
        }),
      );
    }

    if (guestDeviceHash) {
      const previousGuests = await this.participantRepo.find({
        where: {
          meetingId: meeting.id,
          identityType: 'GUEST',
          guestDeviceHash,
        },
        order: { createdAt: 'DESC' },
      });
      const existingGuest = previousGuests.find(
        (row) => row.lifecycleStatus !== 'kicked' && Boolean(row.leftAt),
      );
      if (existingGuest) {
        existingGuest.displayName = ctx.displayName || existingGuest.displayName;
        existingGuest.email = ctx.email ?? existingGuest.email;
        return this.participantRepo.save(existingGuest);
      }
    }

    return this.participantRepo.save(
      this.participantRepo.create({
        meetingId: meeting.id,
        participantType: 'external',
        userId: null,
        taskioIdentityId: null,
        identityType: 'GUEST',
        lifecycleStatus: 'waiting',
        email: ctx.email ?? null,
        displayName: ctx.displayName,
        guestDeviceHash: guestDeviceHash ?? null,
        role: 'attendee',
        joinSource: 'link',
        invitedAt: new Date(),
      }),
    );
  }

  shouldUseWaitingRoom(meeting: Meeting, participant: MeetingParticipant): boolean {
    if (participant.role === 'host' || participant.role === 'co_host') {
      return false;
    }
    if (
      meeting.organizerIdentityId &&
      participant.taskioIdentityId === meeting.organizerIdentityId
    ) {
      return false;
    }
    if (
      participant.joinedAt &&
      participant.leftAt &&
      participant.lifecycleStatus !== 'kicked'
    ) {
      return false;
    }
    const policy = meetingAccessPolicy(meeting);
    if (participant.identityType === 'TASKIO_USER') {
      if (policy.mode === 'anyone_with_link_approval') {
        return meeting.settings?.waitingRoomEnabled ?? true;
      }
      return false;
    }
    if (waitingRequiredByPolicy(policy)) {
      return meeting.settings?.waitingRoomEnabled ?? true;
    }
    return false;
  }

  async createInvitation(input: {
    meetingId: string;
    email: string;
    invitedByIdentityId: string;
    role?: 'host' | 'attendee';
    expiresAt?: Date | null;
  }): Promise<MeetingInvitation> {
    const token = randomBytes(24).toString('base64url');
    return this.invitationRepo.save(
      this.invitationRepo.create({
        meetingId: input.meetingId,
        email: input.email.trim().toLowerCase(),
        invitedByIdentityId: input.invitedByIdentityId,
        role: input.role ?? 'attendee',
        status: 'pending',
        invitationToken: token,
        expiresAt: input.expiresAt ?? null,
      }),
    );
  }

  serializeParticipant(p: MeetingParticipant): Record<string, unknown> {
    return {
      id: p.id,
      meetingId: p.meetingId,
      identityType: p.identityType as ParticipantIdentityType,
      taskioIdentityId: p.taskioIdentityId,
      displayName: p.displayName,
      email: p.email,
      avatarUrl: p.avatarUrl,
      role: p.role,
      lifecycleStatus: p.lifecycleStatus,
      externalProvider: p.externalProvider,
    };
  }

  async getTaskioIdentity(id: string): Promise<TaskioIdentity | null> {
    return this.taskioIdentityService.findById(id);
  }

  /** OIDC upsert when user chooses to create a Taskio Meet account. */
  async upsertFromOidc(input: {
    provider: 'GOOGLE' | 'MICROSOFT';
    providerSubject: string;
    email?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  }): Promise<TaskioIdentity> {
    return this.taskioIdentityService.upsert({
      provider: input.provider,
      providerSubject: input.providerSubject,
      email: input.email,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
    });
  }

  normalizePolicyInput(
    raw?: Partial<MeetingAccessPolicy>,
  ): MeetingAccessPolicy {
    return normalizeAccessPolicy(raw);
  }

}
