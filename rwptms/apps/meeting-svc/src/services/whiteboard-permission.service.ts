import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import {
  MeetingSessionService,
  type WhiteboardWriteRequest,
} from './meeting-session.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

export type WhiteboardRole = 'host' | 'editor' | 'viewer';

/**
 * Exclusive whiteboard edit lock:
 * - Everyone in the room sees live updates (viewers included).
 * - Host always can draw.
 * - At most one non-host editor at a time (grant replaces previous editor).
 * - Viewers request write; host grants/revokes (same UX as live notes).
 */
@Injectable()
export class WhiteboardPermissionService {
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

    let meeting: Meeting | null = null;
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
  ): Promise<{
    role: WhiteboardRole;
    canWrite: boolean;
    participantId: string | null;
  }> {
    const participantId = await this.resolveParticipantId(meeting, opts);
    if (opts.userId && meeting.hostUserId === opts.userId) {
      return { role: 'host', canWrite: true, participantId };
    }
    const session = await this.sessionService.get(meeting.id);
    if (
      participantId &&
      session?.whiteboardEditorId &&
      session.whiteboardEditorId === participantId
    ) {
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
    role: WhiteboardRole;
    editorId: string | null;
    meetingId: string;
    whiteboardId: string | null;
  }> {
    const meeting = await this.resolveMeeting(input);
    const { role, canWrite } = await this.resolveRole(meeting, input);
    const session = await this.sessionService.get(meeting.id);
    return {
      canWrite,
      role,
      editorId: session?.whiteboardEditorId ?? null,
      meetingId: meeting.id,
      whiteboardId: meeting.whiteboardId ?? session?.whiteboardId ?? null,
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
    return {
      meetingId: meeting.id,
      whiteboardId: meeting.whiteboardId ?? session.whiteboardId ?? null,
      canWrite,
      role,
      participantId,
      /** Exclusive non-host editor (null when only host can write). */
      editorId: session.whiteboardEditorId,
      exclusive: true,
      pendingRequests:
        role === 'host' ? session.whiteboardWriteRequests : undefined,
    };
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
    const existing = session.whiteboardWriteRequests.find(
      (r) => r.participantId === participantId,
    );
    if (!existing) {
      const displayName =
        input.displayName?.trim() ||
        session.participants[participantId]?.displayName ||
        'Participant';
      const req: WhiteboardWriteRequest = {
        participantId,
        displayName,
        requestedAt: new Date().toISOString(),
      };
      session.whiteboardWriteRequests.push(req);
      await this.sessionService.patchWhiteboardPermissions(
        meeting.id,
        meeting.organizationId,
        {
          whiteboardEditorId: session.whiteboardEditorId,
          whiteboardWriteRequests: session.whiteboardWriteRequests,
        },
      );
    }

    await this.emitPermissionChanged(meeting);
    return {
      ok: true,
      pending: true,
      meetingId: meeting.id,
      participantId,
      pendingRequests: session.whiteboardWriteRequests,
      editorId: session.whiteboardEditorId,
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
        message: 'Only the meeting host can grant whiteboard write access',
      });
    }
    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );

    const previousEditorId = session.whiteboardEditorId;
    // Exclusive: new grant replaces any previous non-host editor.
    session.whiteboardEditorId = input.participantId;
    session.whiteboardWriteRequests = session.whiteboardWriteRequests.filter(
      (r) => r.participantId !== input.participantId,
    );
    await this.sessionService.patchWhiteboardPermissions(
      meeting.id,
      meeting.organizationId,
      {
        whiteboardEditorId: session.whiteboardEditorId,
        whiteboardWriteRequests: session.whiteboardWriteRequests,
      },
    );

    if (previousEditorId && previousEditorId !== input.participantId) {
      await this.emitPermissionChanged(meeting, {
        participantId: previousEditorId,
        canWrite: false,
        role: 'viewer',
      });
    }
    await this.emitPermissionChanged(meeting, {
      participantId: input.participantId,
      canWrite: true,
      role: 'editor',
    });

    return {
      ok: true,
      meetingId: meeting.id,
      exclusive: true,
      editorId: session.whiteboardEditorId,
      previousEditorId: previousEditorId ?? null,
      pendingRequests: session.whiteboardWriteRequests,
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
        message: 'Only the meeting host can revoke whiteboard write access',
      });
    }
    const session = await this.sessionService.getOrCreate(
      meeting.id,
      meeting.organizationId,
    );
    if (session.whiteboardEditorId === input.participantId) {
      session.whiteboardEditorId = null;
    }
    session.whiteboardWriteRequests = session.whiteboardWriteRequests.filter(
      (r) => r.participantId !== input.participantId,
    );
    await this.sessionService.patchWhiteboardPermissions(
      meeting.id,
      meeting.organizationId,
      {
        whiteboardEditorId: session.whiteboardEditorId,
        whiteboardWriteRequests: session.whiteboardWriteRequests,
      },
    );
    await this.emitPermissionChanged(meeting, {
      participantId: input.participantId,
      canWrite: false,
      role: 'viewer',
    });
    return {
      ok: true,
      meetingId: meeting.id,
      exclusive: true,
      editorId: session.whiteboardEditorId,
      pendingRequests: session.whiteboardWriteRequests,
    };
  }

  private async emitPermissionChanged(
    meeting: Meeting,
    target?: {
      participantId: string;
      canWrite: boolean;
      role: WhiteboardRole;
    },
  ): Promise<void> {
    const session = await this.sessionService.get(meeting.id);
    this.collabClient.emit(NATS_PATTERNS.COLLAB.WHITEBOARD_PERMISSION_CHANGED, {
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      whiteboardId: meeting.whiteboardId ?? session?.whiteboardId ?? null,
      editorId: session?.whiteboardEditorId ?? null,
      exclusive: true,
      pendingRequests: session?.whiteboardWriteRequests ?? [],
      ...(target ?? {}),
    });
  }
}
