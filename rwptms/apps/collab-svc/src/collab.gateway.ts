import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Inject, Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { createCorsOriginDelegate, NATS_PATTERNS } from '@rwptms/shared';
import { CollabService } from './services/collab.service';

@WebSocketGateway({
  cors: { origin: createCorsOriginDelegate(), credentials: true },
  path: '/collab',
  namespace: '/',
})
export class CollabGateway implements OnGatewayConnection {
  private readonly logger = new Logger(CollabGateway.name);
  private readonly secret: string;

  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly config: ConfigService,
    private readonly collabService: CollabService,
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
  ) {
    this.secret =
      config.get<string>('COLLAB_TOKEN_SECRET') ??
      config.get<string>('JWT_SECRET') ??
      'dev-collab-secret';
  }

  private verifyToken(token: string): Record<string, unknown> | null {
    try {
      const [header, body, sig] = token.split('.');
      if (!header || !body || !sig) return null;
      const expected = createHmac('sha256', this.secret)
        .update(`${header}.${body}`)
        .digest('base64url');
      if (expected !== sig) return null;
      const payload = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as Record<string, unknown>;
      if (
        typeof payload.exp === 'number' &&
        payload.exp < Math.floor(Date.now() / 1000)
      ) {
        return null;
      }
      return payload;
    } catch {
      return null;
    }
  }

  handleConnection(client: Socket): void {
    const token =
      (client.handshake.auth?.token as string) ||
      (client.handshake.query?.token as string);
    if (!token) {
      client.disconnect(true);
      return;
    }
    const payload = this.verifyToken(token);
    if (!payload) {
      client.disconnect(true);
      return;
    }
    (client.data as { collab: Record<string, unknown> }).collab = payload;
    this.logger.debug(`Collab client connected typ=${payload.typ}`);
  }

  private collabPayload(client: Socket): Record<string, unknown> {
    return (client.data as { collab?: Record<string, unknown> }).collab ?? {};
  }

  private async checkLiveDocWrite(input: {
    meetingId: string;
    organizationId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<{
    canWrite: boolean;
    role: string;
    editors: string[];
    meetingId?: string;
  }> {
    try {
      const result = await firstValueFrom(
        this.meetingClient
          .send(NATS_PATTERNS.MEETING.LIVE_DOC_CAN_WRITE, {
            meetingId: input.meetingId,
            orgId: input.organizationId,
            userId: input.userId ?? null,
            participantId: input.participantId ?? null,
          })
          .pipe(
            timeout(3000),
            catchError((err) => {
              this.logger.warn(
                `LIVE_DOC_CAN_WRITE failed: ${(err as Error).message}`,
              );
              return of({
                canWrite: false,
                role: 'viewer',
                editors: [],
                meetingId: input.meetingId,
              });
            }),
          ),
      );
      return {
        canWrite: Boolean(result?.canWrite),
        role: (result?.role as string) ?? 'viewer',
        editors: (result?.editors as string[]) ?? [],
        meetingId:
          (typeof result?.meetingId === 'string' && result.meetingId) ||
          input.meetingId,
      };
    } catch {
      return {
        canWrite: false,
        role: 'viewer',
        editors: [],
        meetingId: input.meetingId,
      };
    }
  }

  private async getLiveDocPermissions(input: {
    meetingId: string;
    organizationId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<Record<string, unknown>> {
    try {
      return await firstValueFrom(
        this.meetingClient
          .send(NATS_PATTERNS.MEETING.LIVE_DOC_PERMISSIONS, {
            meetingId: input.meetingId,
            orgId: input.organizationId,
            userId: input.userId ?? null,
            participantId: input.participantId ?? null,
          })
          .pipe(
            timeout(3000),
            catchError(() =>
              of({
                canWrite: false,
                role: 'viewer',
                editors: [],
              }),
            ),
          ),
      );
    } catch {
      return { canWrite: false, role: 'viewer', editors: [] };
    }
  }

  private async checkWhiteboardWrite(input: {
    meetingId: string;
    organizationId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<{
    canWrite: boolean;
    role: string;
    editorId: string | null;
    meetingId?: string;
    whiteboardId?: string | null;
  }> {
    try {
      const result = await firstValueFrom(
        this.meetingClient
          .send(NATS_PATTERNS.MEETING.WHITEBOARD_CAN_WRITE, {
            meetingId: input.meetingId,
            orgId: input.organizationId,
            userId: input.userId ?? null,
            participantId: input.participantId ?? null,
          })
          .pipe(
            timeout(3000),
            catchError((err) => {
              this.logger.warn(
                `WHITEBOARD_CAN_WRITE failed: ${(err as Error).message}`,
              );
              return of({
                canWrite: false,
                role: 'viewer',
                editorId: null,
                meetingId: input.meetingId,
                whiteboardId: null,
              });
            }),
          ),
      );
      return {
        canWrite: Boolean(result?.canWrite),
        role: (result?.role as string) ?? 'viewer',
        editorId: (result?.editorId as string | null) ?? null,
        meetingId:
          (typeof result?.meetingId === 'string' && result.meetingId) ||
          input.meetingId,
        whiteboardId: (result?.whiteboardId as string | null) ?? null,
      };
    } catch {
      return {
        canWrite: false,
        role: 'viewer',
        editorId: null,
        meetingId: input.meetingId,
        whiteboardId: null,
      };
    }
  }

  private async getWhiteboardPermissions(input: {
    meetingId: string;
    organizationId?: string;
    userId?: string | null;
    participantId?: string | null;
  }): Promise<Record<string, unknown>> {
    try {
      return await firstValueFrom(
        this.meetingClient
          .send(NATS_PATTERNS.MEETING.WHITEBOARD_PERMISSIONS, {
            meetingId: input.meetingId,
            orgId: input.organizationId,
            userId: input.userId ?? null,
            participantId: input.participantId ?? null,
          })
          .pipe(
            timeout(3000),
            catchError(() =>
              of({
                canWrite: false,
                role: 'viewer',
                editorId: null,
                exclusive: true,
              }),
            ),
          ),
      );
    } catch {
      return {
        canWrite: false,
        role: 'viewer',
        editorId: null,
        exclusive: true,
      };
    }
  }

  broadcastLiveDocPermissionChanged(payload: {
    meetingId: string;
    participantId?: string;
    canWrite?: boolean;
    role?: string;
    editors?: string[];
    pendingRequests?: unknown[];
  }): void {
    if (!this.server) return;
    this.server.to(`doc:${payload.meetingId}`).emit('livedoc:permission_changed', {
      meetingId: payload.meetingId,
      participantId: payload.participantId,
      canWrite: payload.canWrite,
      role: payload.role,
      editors: payload.editors ?? [],
      pendingRequests: payload.pendingRequests,
    });
  }

  broadcastWhiteboardPermissionChanged(payload: {
    meetingId: string;
    whiteboardId?: string | null;
    participantId?: string;
    canWrite?: boolean;
    role?: string;
    editorId?: string | null;
    exclusive?: boolean;
    pendingRequests?: unknown[];
  }): void {
    if (!this.server) return;
    const event = {
      meetingId: payload.meetingId,
      whiteboardId: payload.whiteboardId ?? null,
      participantId: payload.participantId,
      canWrite: payload.canWrite,
      role: payload.role,
      editorId: payload.editorId ?? null,
      exclusive: payload.exclusive ?? true,
      pendingRequests: payload.pendingRequests,
    };
    if (payload.whiteboardId) {
      this.server
        .to(`wb:${payload.whiteboardId}`)
        .emit('whiteboard:permission_changed', event);
    }
    // Also fan out by meeting id for clients that joined before whiteboardId was known.
    this.server
      .to(`wb-meeting:${payload.meetingId}`)
      .emit('whiteboard:permission_changed', event);
  }

  @SubscribeMessage('whiteboard:join')
  async onWhiteboardJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { whiteboardId: string },
  ) {
    const auth = this.collabPayload(client);
    const whiteboardId =
      body.whiteboardId || (auth.whiteboardId as string | undefined) || '';
    if (!whiteboardId) {
      return { ok: false, code: 'VALIDATION_ERROR' };
    }

    const meetingIdHint =
      (typeof auth.meetingId === 'string' && auth.meetingId) || '';
    const organizationId =
      (auth.organizationId as string | undefined) || '';

    let perms: Record<string, unknown> = {
      canWrite: false,
      role: 'viewer',
      editorId: null,
      exclusive: true,
    };
    if (meetingIdHint) {
      perms = await this.getWhiteboardPermissions({
        meetingId: meetingIdHint,
        organizationId: organizationId || undefined,
        userId: (auth.userId as string | null) ?? null,
        participantId: (auth.participantId as string | null) ?? null,
      });
    }

    const meetingId =
      (typeof perms.meetingId === 'string' && perms.meetingId) || meetingIdHint;

    const room = `wb:${whiteboardId}`;
    await client.join(room);
    if (meetingId) {
      await client.join(`wb-meeting:${meetingId}`);
    }

    const snapshot = await this.collabService.getWhiteboardSnapshot(whiteboardId);
    return {
      ok: true,
      snapshotJson: snapshot,
      meetingId: meetingId || undefined,
      whiteboardId,
      canWrite: Boolean(perms.canWrite),
      role: (perms.role as string) ?? 'viewer',
      editorId: (perms.editorId as string | null) ?? null,
      exclusive: true,
      pendingRequests: perms.pendingRequests,
    };
  }

  @SubscribeMessage('whiteboard:update')
  async onWhiteboardUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { whiteboardId: string; snapshotJson: string },
  ) {
    const auth = this.collabPayload(client);
    const whiteboardId =
      body.whiteboardId || (auth.whiteboardId as string | undefined) || '';
    const meetingIdHint =
      (typeof auth.meetingId === 'string' && auth.meetingId) || '';
    if (!whiteboardId || !meetingIdHint) {
      return { ok: false, code: 'VALIDATION_ERROR' };
    }

    const writeCheck = await this.checkWhiteboardWrite({
      meetingId: meetingIdHint,
      organizationId: (auth.organizationId as string | undefined) ?? undefined,
      userId: (auth.userId as string | null) ?? null,
      participantId: (auth.participantId as string | null) ?? null,
    });

    if (!writeCheck.canWrite) {
      return { ok: false, code: 'WHITEBOARD_READ_ONLY' };
    }

    await this.collabService.saveWhiteboardSnapshot(
      whiteboardId,
      body.snapshotJson,
    );
    client.to(`wb:${whiteboardId}`).emit('whiteboard:update', {
      snapshotJson: body.snapshotJson,
      from: client.id,
      meetingId: writeCheck.meetingId || meetingIdHint,
      participantId: auth.participantId ?? null,
      userId: auth.userId ?? null,
    });
    return { ok: true };
  }

  @SubscribeMessage('livedoc:join')
  async onLiveDocJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId: string; organizationId: string },
  ) {
    const auth = this.collabPayload(client);
    // Prefer UUID from the signed collab token; body may incorrectly send joinToken.
    const meetingIdHint =
      (typeof auth.meetingId === 'string' && auth.meetingId) ||
      body.meetingId ||
      '';
    const organizationId =
      body.organizationId ||
      (auth.organizationId as string | undefined) ||
      '';
    if (!meetingIdHint || !organizationId) {
      return { ok: false, code: 'VALIDATION_ERROR' };
    }

    const perms = await this.getLiveDocPermissions({
      meetingId: meetingIdHint,
      organizationId,
      userId: (auth.userId as string | null) ?? null,
      participantId: (auth.participantId as string | null) ?? null,
    });
    const meetingId =
      (typeof perms.meetingId === 'string' && perms.meetingId) || meetingIdHint;

    await this.collabService.ensureLiveDoc({
      meetingId,
      organizationId,
    });
    const room = `doc:${meetingId}`;
    await client.join(room);

    return {
      ok: true,
      content: this.collabService.getLiveDocContent(meetingId),
      meetingId,
      canWrite: Boolean(perms.canWrite),
      role: (perms.role as string) ?? 'viewer',
      editors: (perms.editors as string[]) ?? [],
      pendingRequests: perms.pendingRequests,
    };
  }

  @SubscribeMessage('livedoc:update')
  async onLiveDocUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId: string; content: string },
  ) {
    const auth = this.collabPayload(client);
    const meetingIdHint =
      (typeof auth.meetingId === 'string' && auth.meetingId) ||
      body.meetingId ||
      '';
    if (!meetingIdHint) {
      return { ok: false, code: 'VALIDATION_ERROR' };
    }

    const writeCheck = await this.checkLiveDocWrite({
      meetingId: meetingIdHint,
      organizationId: (auth.organizationId as string | undefined) ?? undefined,
      userId: (auth.userId as string | null) ?? null,
      participantId: (auth.participantId as string | null) ?? null,
    });

    if (!writeCheck.canWrite) {
      return { ok: false, code: 'LIVE_DOC_READ_ONLY' };
    }

    const meetingId = writeCheck.meetingId || meetingIdHint;
    this.collabService.setLiveDocContent(meetingId, body.content);
    client.to(`doc:${meetingId}`).emit('livedoc:update', {
      content: body.content,
      from: client.id,
      meetingId,
      participantId: auth.participantId ?? null,
      userId: auth.userId ?? null,
    });
    return { ok: true, meetingId };
  }
}
