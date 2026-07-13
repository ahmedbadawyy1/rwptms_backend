import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import { createHmac } from 'crypto';
import { ConfigService } from '@nestjs/config';
import { createCorsOriginDelegate } from '@rwptms/shared';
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

  @SubscribeMessage('whiteboard:join')
  async onWhiteboardJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { whiteboardId: string },
  ) {
    const room = `wb:${body.whiteboardId}`;
    await client.join(room);
    const snapshot = this.collabService.getWhiteboardSnapshot(body.whiteboardId);
    return { ok: true, snapshotJson: snapshot };
  }

  @SubscribeMessage('whiteboard:update')
  async onWhiteboardUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { whiteboardId: string; snapshotJson: string },
  ) {
    await this.collabService.saveWhiteboardSnapshot(
      body.whiteboardId,
      body.snapshotJson,
    );
    client.to(`wb:${body.whiteboardId}`).emit('whiteboard:update', {
      snapshotJson: body.snapshotJson,
      from: client.id,
    });
    return { ok: true };
  }

  @SubscribeMessage('livedoc:join')
  async onLiveDocJoin(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId: string; organizationId: string },
  ) {
    await this.collabService.ensureLiveDoc({
      meetingId: body.meetingId,
      organizationId: body.organizationId,
    });
    const room = `doc:${body.meetingId}`;
    await client.join(room);
    return {
      ok: true,
      content: this.collabService.getLiveDocContent(body.meetingId),
    };
  }

  @SubscribeMessage('livedoc:update')
  async onLiveDocUpdate(
    @ConnectedSocket() client: Socket,
    @MessageBody() body: { meetingId: string; content: string },
  ) {
    this.collabService.setLiveDocContent(body.meetingId, body.content);
    client.to(`doc:${body.meetingId}`).emit('livedoc:update', {
      content: body.content,
      from: client.id,
    });
    return { ok: true };
  }
}
