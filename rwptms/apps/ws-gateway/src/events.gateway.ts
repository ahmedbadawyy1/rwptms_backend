import { Inject, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, catchError, of } from 'rxjs';
import Redis from 'ioredis';
import {
  isPermissiveCorsList,
  isProductionEnv,
  NATS_PATTERNS,
  parseCsvList,
  UserRole,
} from '@rwptms/shared';

const wsCorsOrigins = parseCsvList(
  process.env.WS_CORS_ORIGINS ?? process.env.CORS_ORIGINS,
);

if (isProductionEnv() && wsCorsOrigins.length === 0) {
  throw new Error('WS_CORS_ORIGINS or CORS_ORIGINS must be set in production.');
}

const wsCorsOrigin:
  | true
  | string[]
  | ((
      origin: string | undefined,
      cb: (err: Error | null, allow?: boolean) => void,
    ) => void) = isPermissiveCorsList(wsCorsOrigins)
  ? true
  : wsCorsOrigins.length > 0
    ? wsCorsOrigins
    : (
        origin: string | undefined,
        cb: (err: Error | null, allow?: boolean) => void,
      ) => {
        if (!origin) return cb(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)) {
          return cb(null, true);
        }
        cb(null, false);
      };

@WebSocketGateway({
  cors: { origin: wsCorsOrigin, credentials: true },
  namespace: '/',
})
@Injectable()
export class EventsGateway
  implements
    OnGatewayConnection,
    OnGatewayDisconnect,
    OnGatewayInit,
    OnModuleDestroy
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EventsGateway.name);
  private pingInterval: NodeJS.Timeout | null = null;
  private readonly pendingPings = new Map<string, NodeJS.Timeout>();

  constructor(
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
    @Inject('REDIS') private readonly redis: Redis,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token as string | undefined;
    if (!token) {
      client.emit('error', { code: 'UNAUTHORIZED' });
      client.disconnect();
      return;
    }

    let payload: { userId: string; orgId: string; role: UserRole };
    try {
      payload = await firstValueFrom(
        this.authClient.send(NATS_PATTERNS.AUTH.VALIDATE_TOKEN, {
          accessToken: token,
        }),
      );
    } catch (err) {
      const msg =
        (err as { response?: { code?: string; message?: string } })?.response
          ?.message ??
        (err as Error)?.message ??
        (typeof err === 'object' && err !== null
          ? JSON.stringify(err)
          : String(err));
      this.logger.warn(`Auth failed for socket ${client.id}: ${msg}`);
      client.emit('error', { code: 'UNAUTHORIZED' });
      client.disconnect();
      return;
    }

    const { userId, orgId, role } = payload;
    client.data = { userId, orgId, role };

    client.join(`org:${orgId}`);
    client.join(`user:${userId}`);
    if (
      role === UserRole.MANAGER ||
      role === UserRole.ORG_ADMIN ||
      role === UserRole.SUPER_ADMIN
    ) {
      client.join(`manager:${userId}`);
    }

    try {
      await this.redis.setex(`socket:${userId}`, 90, client.id);
    } catch (err) {
      this.logger.error(
        'Failed to write socket mapping to Redis',
        err as Error,
      );
    }

    // Join channel rooms for communication
    try {
      const channelIds = await firstValueFrom(
        this.commClient
          .send(NATS_PATTERNS.COMM.CHANNEL_LIST, { userId, orgId })
          .pipe(catchError(() => of([]))),
      ) as Array<{ id: string }>;
      for (const ch of channelIds) {
        if (ch?.id) client.join(`channel:${ch.id}`);
      }
    } catch {
      // Non-fatal: comm-svc may not be running yet
    }

    // Handle typing indicators
    client.on('typing:start', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      this.server.to(`channel:${data.channelId}`).emit('user:typing', {
        userId,
        channelId: data.channelId,
        isTyping: true,
      });
    });

    client.on('typing:stop', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      this.server.to(`channel:${data.channelId}`).emit('user:typing', {
        userId,
        channelId: data.channelId,
        isTyping: false,
      });
    });

    // Join/leave individual channel rooms dynamically
    client.on('channel:join', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      client.join(`channel:${data.channelId}`);
    });

    client.on('channel:leave', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      client.leave(`channel:${data.channelId}`);
    });

    /** §11 — project board / backlog collaboration */
    client.on('project:join', (data: { projectId?: string }) => {
      if (!data?.projectId) return;
      client.join(`project:${data.projectId}`);
    });

    client.on('project:leave', (data: { projectId?: string }) => {
      if (!data?.projectId) return;
      client.leave(`project:${data.projectId}`);
    });

    // Mark messages as read
    client.on('message:read', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      this.commClient.emit(NATS_PATTERNS.COMM.CHANNEL_MARK_READ, {
        userId,
        orgId,
        channelId: data.channelId,
      });
    });

    // ─── Screen sharing (Socket.io signalling — no media passes through here) ───
    client.on(
      'screen-share:start',
      (data: { roomId: string; channelId: string }) => {
        if (!data?.roomId || !data?.channelId) return;
        // Broadcast immediately to channel for low-latency UI update
        this.server
          .to(`channel:${data.channelId}`)
          .emit('voice:screen_share_started', { userId, roomId: data.roomId });
        // Persist state to DB via comm-svc
        this.commClient.emit(NATS_PATTERNS.COMM.VOICE_SCREEN_SHARE_UPDATE, {
          userId,
          roomId: data.roomId,
          isSharing: true,
        });
      },
    );

    client.on(
      'screen-share:stop',
      (data: { roomId: string; channelId: string }) => {
        if (!data?.roomId || !data?.channelId) return;
        this.server
          .to(`channel:${data.channelId}`)
          .emit('voice:screen_share_stopped', { userId, roomId: data.roomId });
        this.commClient.emit(NATS_PATTERNS.COMM.VOICE_SCREEN_SHARE_UPDATE, {
          userId,
          roomId: data.roomId,
          isSharing: false,
        });
      },
    );

    client.on('pong', () => {
      const timeout = this.pendingPings.get(client.id);
      if (timeout) {
        clearTimeout(timeout);
        this.pendingPings.delete(client.id);
      }
    });

    this.logger.log(`User ${userId} connected`);
  }

  async handleDisconnect(client: Socket): Promise<void> {
    const userId = client.data?.userId as string | undefined;
    if (userId) {
      try {
        await this.redis.del(`socket:${userId}`);
      } catch (err) {
        this.logger.error(
          'Failed to delete socket mapping from Redis',
          err as Error,
        );
      }
    }
  }

  afterInit(server: Server): void {
    this.server = server;
    this.pingInterval = setInterval(() => {
      const socketMap = this.server?.sockets?.sockets;
      if (!socketMap) return;
      for (const socket of socketMap.values()) {
        if (this.pendingPings.has(socket.id)) continue;
        const timeout = setTimeout(() => {
          this.pendingPings.delete(socket.id);
          if (socket.connected) {
            socket.disconnect(true);
          }
        }, 10_000);
        this.pendingPings.set(socket.id, timeout);
        socket.emit('ping');
      }
    }, 30_000);
  }

  onModuleDestroy(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    for (const timeout of this.pendingPings.values()) {
      clearTimeout(timeout);
    }
    this.pendingPings.clear();
  }
}
