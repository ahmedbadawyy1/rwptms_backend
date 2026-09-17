import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createHmac, randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { Meeting, MeetingParticipant } from '../entities';
import { MeetingSessionService } from './meeting-session.service';
import { WhiteboardPermissionService } from './whiteboard-permission.service';
import { resolveMeetingFromJoinToken } from '../utils/resolve-meeting-from-join-token';

@Injectable()
export class WhiteboardBridgeService {
  private readonly logger = new Logger(WhiteboardBridgeService.name);
  private readonly collabSecret: string;
  private readonly collabWsUrl: string;

  constructor(
    private readonly config: ConfigService,
    @InjectRepository(Meeting)
    private readonly meetingRepo: Repository<Meeting>,
    @InjectRepository(MeetingParticipant)
    private readonly participantRepo: Repository<MeetingParticipant>,
    private readonly sessionService: MeetingSessionService,
    private readonly whiteboardPermission: WhiteboardPermissionService,
    @Inject('COLLAB_SERVICE') private readonly collabClient: ClientProxy,
  ) {
    this.collabSecret =
      config.get<string>('COLLAB_TOKEN_SECRET') ??
      config.get<string>('JWT_SECRET') ??
      'dev-collab-secret';
    this.collabWsUrl =
      config.get<string>('COLLAB_WS_URL') ?? 'ws://localhost:3025/collab';
  }

  mintCollabToken(payload: Record<string, unknown>, ttlSec = 3600): string {
    const header = Buffer.from(
      JSON.stringify({ alg: 'HS256', typ: 'JWT' }),
    ).toString('base64url');
    const body = Buffer.from(
      JSON.stringify({
        ...payload,
        exp: Math.floor(Date.now() / 1000) + ttlSec,
        iat: Math.floor(Date.now() / 1000),
        jti: randomBytes(8).toString('hex'),
      }),
    ).toString('base64url');
    const sig = createHmac('sha256', this.collabSecret)
      .update(`${header}.${body}`)
      .digest('base64url');
    return `${header}.${body}.${sig}`;
  }

  private async assertParticipant(
    meeting: Meeting,
    userId?: string | null,
    participantId?: string | null,
  ) {
    if (userId && meeting.hostUserId === userId) return;
    if (userId) {
      const p = await this.participantRepo.findOne({
        where: { meetingId: meeting.id, userId },
      });
      if (p) return;
    }
    if (participantId) {
      const p = await this.participantRepo.findOne({
        where: { id: participantId, meetingId: meeting.id },
      });
      if (p) return;
    }
    const inRoom = await this.sessionService.isActiveParticipant(meeting.id, {
      userId: userId ?? undefined,
      participantId: participantId ?? undefined,
    });
    if (!inRoom) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Must be a meeting participant',
      });
    }
  }

  async createOrGetWhiteboard(input: {
    meetingId: string;
    orgId: string;
    userId: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    await this.assertParticipant(meeting, input.userId);

    let whiteboardId = meeting.whiteboardId;
    if (!whiteboardId) {
      try {
        const created = await firstValueFrom(
          this.collabClient.send(NATS_PATTERNS.COLLAB.WHITEBOARD_CREATE, {
            meetingId: meeting.id,
            organizationId: meeting.organizationId,
            createdBy: input.userId,
          }),
        );
        whiteboardId = created.id as string;
        meeting.whiteboardId = whiteboardId;
        await this.meetingRepo.save(meeting);
        await this.sessionService.setWhiteboard(
          meeting.id,
          meeting.organizationId,
          whiteboardId,
        );
      } catch (err) {
        this.logger.error(`Whiteboard create failed: ${(err as Error).message}`);
        throw new RpcException({
          code: 'COLLAB_UNAVAILABLE',
          message: 'Collaboration service unavailable',
        });
      }
    }

    const { role, canWrite, participantId } =
      await this.whiteboardPermission.resolveRole(meeting, {
        userId: input.userId,
      });

    const token = this.mintCollabToken({
      typ: 'whiteboard',
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      whiteboardId,
      userId: input.userId,
      participantId,
    });

    return {
      whiteboardId,
      collabToken: token,
      wsUrl: `${this.collabWsUrl}/whiteboard/${whiteboardId}`,
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      canWrite,
      role,
      exclusive: true,
      editorId: (await this.sessionService.get(meeting.id))?.whiteboardEditorId ?? null,
    };
  }

  async getWhiteboard(input: {
    meetingId: string;
    orgId: string;
    userId: string;
  }): Promise<Record<string, unknown>> {
    const meeting = await this.meetingRepo.findOne({
      where: { id: input.meetingId, organizationId: input.orgId },
    });
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    await this.assertParticipant(meeting, input.userId);
    if (!meeting.whiteboardId) {
      return { whiteboardId: null };
    }
    const { role, canWrite, participantId } =
      await this.whiteboardPermission.resolveRole(meeting, {
        userId: input.userId,
      });
    const session = await this.sessionService.get(meeting.id);
    try {
      const meta = await firstValueFrom(
        this.collabClient.send(NATS_PATTERNS.COLLAB.WHITEBOARD_GET, {
          whiteboardId: meeting.whiteboardId,
          organizationId: meeting.organizationId,
        }),
      );
      const token = this.mintCollabToken({
        typ: 'whiteboard',
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        whiteboardId: meeting.whiteboardId,
        userId: input.userId,
        participantId,
      });
      return {
        ...meta,
        whiteboardId: meeting.whiteboardId,
        collabToken: token,
        wsUrl: `${this.collabWsUrl}/whiteboard/${meeting.whiteboardId}`,
        meetingId: meeting.id,
        organizationId: meeting.organizationId,
        canWrite,
        role,
        exclusive: true,
        editorId: session?.whiteboardEditorId ?? null,
      };
    } catch {
      return {
        whiteboardId: meeting.whiteboardId,
        canWrite,
        role,
        exclusive: true,
        editorId: session?.whiteboardEditorId ?? null,
      };
    }
  }

  async guestWhiteboardToken(joinToken: string, participantId?: string) {
    const meeting = await resolveMeetingFromJoinToken(
      this.meetingRepo,
      joinToken,
    );
    await this.assertParticipant(meeting, null, participantId);
    if (!meeting.whiteboardId) {
      const created = await firstValueFrom(
        this.collabClient.send(NATS_PATTERNS.COLLAB.WHITEBOARD_CREATE, {
          meetingId: meeting.id,
          organizationId: meeting.organizationId,
          createdBy: participantId ?? 'guest',
        }),
      );
      meeting.whiteboardId = created.id as string;
      await this.meetingRepo.save(meeting);
    }
    const { role, canWrite, participantId: resolvedPid } =
      await this.whiteboardPermission.resolveRole(meeting, {
        participantId: participantId ?? null,
      });
    const session = await this.sessionService.get(meeting.id);
    const token = this.mintCollabToken({
      typ: 'whiteboard',
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      whiteboardId: meeting.whiteboardId,
      participantId: resolvedPid ?? participantId ?? null,
      guest: true,
    });
    return {
      whiteboardId: meeting.whiteboardId,
      collabToken: token,
      wsUrl: `${this.collabWsUrl}/whiteboard/${meeting.whiteboardId}`,
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      canWrite,
      role,
      exclusive: true,
      editorId: session?.whiteboardEditorId ?? null,
    };
  }

  async liveDocToken(input: {
    meetingId?: string;
    orgId?: string;
    userId?: string;
    joinToken?: string;
    participantId?: string;
  }): Promise<Record<string, unknown>> {
    let meeting: Meeting | null = null;
    if (input.joinToken) {
      meeting = await resolveMeetingFromJoinToken(
        this.meetingRepo,
        input.joinToken,
      );
    } else if (input.meetingId && input.orgId) {
      meeting = await this.meetingRepo.findOne({
        where: { id: input.meetingId, organizationId: input.orgId },
      });
    }
    if (!meeting) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Meeting not found' });
    }
    await this.assertParticipant(meeting, input.userId, input.participantId);
    await this.sessionService.setHasLiveDoc(
      meeting.id,
      meeting.organizationId,
      true,
    );
    const token = this.mintCollabToken({
      typ: 'live_doc',
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      userId: input.userId ?? null,
      participantId: input.participantId ?? null,
      guest: Boolean(input.joinToken),
    });

    let role: 'host' | 'editor' | 'viewer' = 'viewer';
    let canWrite = false;
    if (input.userId && meeting.hostUserId === input.userId) {
      role = 'host';
      canWrite = true;
    } else {
      const session = await this.sessionService.get(meeting.id);
      const participantId =
        input.participantId ??
        (
          await this.participantRepo.findOne({
            where: {
              meetingId: meeting.id,
              ...(input.userId ? { userId: input.userId } : {}),
            },
          })
        )?.id;
      if (
        participantId &&
        session?.liveDocEditors?.includes(participantId)
      ) {
        role = 'editor';
        canWrite = true;
      }
    }

    return {
      collabToken: token,
      wsUrl: `${this.collabWsUrl}/live-doc/${meeting.id}`,
      meetingId: meeting.id,
      organizationId: meeting.organizationId,
      canWrite,
      role,
    };
  }
}
