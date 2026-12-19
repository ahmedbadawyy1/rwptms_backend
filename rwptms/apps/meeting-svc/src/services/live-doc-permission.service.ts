import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import {
  MeetingSessionService,
  type LiveDocWriteRequest,
} from './meeting-session.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

export type LiveDocRole = 'host' | 'editor' | 'viewer';

@Injectable()
export class LiveDocPermissionService {
  constructor(
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly sessionService: MeetingSessionService,
    @Inject('COLLAB_SERVICE') private readonly collabClient: ClientProxy,
  ) {}

  private isUuid(value: string): boolean {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    );
  }

  private async resolveMeeting(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
  }): Promise<Meeting> {
    let meeting: Meeting | null = null;

    // Guests / FE sometimes pass joinToken in the meetingId field.
    const meetingIdOrToken = input.meetingId?.trim() || undefined;
    const joinToken =
      input.joinToken?.trim() ||
      (meetingIdOrToken && !this.isUuid(meetingIdOrToken)
        ? meetingIdOrToken
        : undefined);
    const meetingId =
      meetingIdOrToken && this.isUuid(meetingIdOrToken)
        ? meetingIdOrToken
        : undefined;

    if (joinToken) {
      meeting = await resolveMeetingFromJoinToken(this.meetingRepo, joinToken);
    } else if (meetingId) {
      meeting = await this.meetingRepo.findOne({
        where: {
          id: meetingId,
          ...(input.orgId ? { organizationId: input.orgId } : {}),
        },
      });
    }
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    return meeting;
  }

  private async resolveParticipantId(
    meeting: Meeting,
    opts: { userId?: string | null; participantId?: string | null },
  ): Promise<string | null> {
    if (opts.participantId) return opts.participantId;
    if (opts.userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId: opts.userId },
      });
      return p?.id ?? null;
    }
    return null;
  }

  async resolveRole(
    meeting: Meeting,
    opts: { userId?: string | null; participantId?: string | null },
  ): Promise<{ role: LiveDocRole; canWrite: boolean; participantId: string | null }> {
    const participantId = await this.resolveParticipantId(meeting, opts);
    if (opts.userId && meeting.hostUserId === opts.userId) {
      return { role: 'host', canWrite: true, participantId };
    }
    const session = await this.sessionService.get(meeting.id);
    const editors = session?.liveDocEditors ?? [];
    if (participantId && editors.includes(participantId)) {
      return { role: 'editor', canWrite: true, participantId };
    }
    return { role: 'viewer', canWrite: false, participantId };
  }

  async canWrite(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<{
    canWrite: boolean;
    role: LiveDocRole;
    editors: string[];
    meetingId: string;
  }> {
    const meeting = await this.resolveMeeting(input);
    const { role, canWrite } = await this.resolveRole(meeting, input);
    const session = await this.sessionService.get(meeting.id);
    return {
      canWrite,
      role,
      editors: session?.liveDocEditors ?? [],
      meetingId: meeting.id,
    };
  }

  async getPermissions(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting(input);
    const { role, canWrite, participantId } = await this.resolveRole(
      meeting,
      input,
    );
    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );
    const payload: Record<string, unknown> = {
      meetingId: meeting.id,
      canWrite,
      role,
      participantId,
      editors: session.liveDocEditors,
      pendingRequests:
        role === 'host' ? session.liveDocWriteRequests : undefined,
    };
    return payload;
  }

  async requestWrite(input: {
    meetingId?: string;
    joinToken?: string;
    orgId?: string;
    userId?: string | null;
    participantId?: string | null;
    displayName?: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting(input);
    const { role, participantId } = await this.resolveRole(meeting, input);
    if (role === 'host' || role === 'editor') {
      return {
        ok: true,
        alreadyCanWrite: true,
        role,
        meetingId: meeting.id,
      };
    }
    if (!participantId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'participantId is required to request write access',
      });
    }
    const inRoom = await this.sessionService.isActiveParticipant(meeting.id, {
      participantId,
      userId: input.userId ?? undefined,
    });
    if (!inRoom) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Must be in the live meeting to request write access',
      });
    }

    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );
    const existing = session.liveDocWriteRequests.find(
      (r) => r.participantId === participantId,
    );
    if (!existing) {
      const displayName =
        input.displayName?.trim() ||
        session.participants[participantId]?.displayName ||
        'Participant';
      const req: LiveDocWriteRequest = {
        participantId,
        displayName,
        requestedAt: new Date().toISOString(),
      };
      session.liveDocWriteRequests.push(req);
      await this.sessionService.patchLiveDocPermissions(
        meeting.id,
        meeting.organizationId,
        {
          liveDocEditors: session.liveDocEditors,
          liveDocWriteRequests: session.liveDocWriteRequests,
        },
      );
    }

    await this.emitPermissionChanged(meeting.id, meeting.organizationId);
    return {
      ok: true,
      pending: true,
      meetingId: meeting.id,
      participantId,
      pendingRequests: session.liveDocWriteRequests,
    };
  }

  async grantWrite(input: {
    meetingId: string;
    orgId: string;
    hostUserId: string;
    participantId: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting({
      meetingId: input.meetingId,
      orgId: input.orgId,
    });
    if (meeting.hostUserId !== input.hostUserId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can grant write access',
      });
    }
    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );
    if (!session.liveDocEditors.includes(input.participantId)) {
      session.liveDocEditors.push(input.participantId);
    }
    session.liveDocWriteRequests = session.liveDocWriteRequests.filter(
      (r) => r.participantId !== input.participantId,
    );
    await this.sessionService.patchLiveDocPermissions(
      meeting.id,
      meeting.organizationId,
      {
        liveDocEditors: session.liveDocEditors,
        liveDocWriteRequests: session.liveDocWriteRequests,
      },
    );
    await this.emitPermissionChanged(meeting.id, meeting.organizationId, {
      participantId: input.participantId,
      canWrite: true,
      role: 'editor',
    });
    return {
      ok: true,
      meetingId: meeting.id,
      editors: session.liveDocEditors,
      pendingRequests: session.liveDocWriteRequests,
    };
  }

  async revokeWrite(input: {
    meetingId: string;
    orgId: string;
    hostUserId: string;
    participantId: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.resolveMeeting({
      meetingId: input.meetingId,
      orgId: input.orgId,
    });
    if (meeting.hostUserId !== input.hostUserId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the meeting host can revoke write access',
      });
    }
    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );
    session.liveDocEditors = session.liveDocEditors.filter(
      (id) => id !== input.participantId,
    );
    session.liveDocWriteRequests = session.liveDocWriteRequests.filter(
      (r) => r.participantId !== input.participantId,
    );
    await this.sessionService.patchLiveDocPermissions(
      meeting.id,
      meeting.organizationId,
      {
        liveDocEditors: session.liveDocEditors,
        liveDocWriteRequests: session.liveDocWriteRequests,
      },
    );
    await this.emitPermissionChanged(meeting.id, meeting.organizationId, {
      participantId: input.participantId,
      canWrite: false,
      role: 'viewer',
    });
    return {
      ok: true,
      meetingId: meeting.id,
      editors: session.liveDocEditors,
      pendingRequests: session.liveDocWriteRequests,
    };
  }

  private async emitPermissionChanged(
    meetingId: string,
    organizationId: string,
    target?: {
      participantId: string;
      canWrite: boolean;
      role: LiveDocRole;
    },
  ): Promise<void> {
    const session = await this.sessionService.get(meetingId);
    this.collabClient.emit(NATS_PATTERNS.COLLAB.LIVE_DOC_PERMISSION_CHANGED, {
      meetingId,
      organizationId,
      editors: session?.liveDocEditors ?? [],
      pendingRequests: session?.liveDocWriteRequests ?? [],
      ...(target ?? {}),
    });
  }
}
