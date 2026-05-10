import { Inject, Injectable, Logger } from '@nestjs/common';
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
import {
  isPermissiveCorsList,
  isProductionEnv,
  NATS_PATTERNS,
  parseCsvList,
  UserRole,
} from '@rwptms/shared';
import {
  SocketRateLimitError,
  UserSocketRegistryService,
} from './user-socket-registry.service';
import { JwtValidationCacheService } from './jwt-validation-cache.service';
import { WsMetricsService } from './metrics.service';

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
  transports: ['websocket'],
  pingInterval: 25_000,
  pingTimeout: 60_000,
})
@Injectable()
export class EventsGateway
  implements OnGatewayConnection, OnGatewayDisconnect, OnGatewayInit
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(EventsGateway.name);

  constructor(
    private readonly socketRegistry: UserSocketRegistryService,
    private readonly jwtCache: JwtValidationCacheService,
    private readonly metrics: WsMetricsService,
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const startedAt = Date.now();
    const token = client.handshake.auth?.token as string | undefined;
    if (!token) {
      this.metrics.connectionsRejectedTotal.inc({ reason: 'no_token' });
      client.emit('error', { code: 'UNAUTHORIZED' });
      client.disconnect();
      return;
    }

    let claims;
    try {
      claims = await this.jwtCache.validate(token);
    } catch (err) {
      const msg =
        (err as { response?: { code?: string; message?: string } })?.response
          ?.message ??
        (err as Error)?.message ??
        (typeof err === 'object' && err !== null
          ? JSON.stringify(err)
          : String(err));
      this.logger.warn(`Auth failed for socket ${client.id}: ${msg}`);
      this.metrics.connectionsRejectedTotal.inc({ reason: 'auth_failed' });
      client.emit('error', { code: 'UNAUTHORIZED' });
      client.disconnect();
      return;
    }

    if (claims.cached) {
      this.metrics.authCacheHitsTotal.inc();
    } else {
      this.metrics.authCacheMissesTotal.inc();
    }

    const { userId, orgId, role, orgPlan: orgPlanClaim } = claims;
    const orgPlan = orgPlanClaim ?? null;

    const ip = this.socketRegistry.getClientIp(client);
    try {
      await this.socketRegistry.assertIpConnectionBudget(ip);
    } catch (e) {
      if (e instanceof SocketRateLimitError) {
        this.logger.warn(
          `WS connection rate limited ip=${ip} (max ${e.limit}/min)`,
        );
        this.metrics.rateLimitedTotal.inc();
        this.metrics.connectionsRejectedTotal.inc({ reason: 'rate_limited' });
        client.emit('error', {
          code: 'RATE_LIMITED',
          message: 'Too many websocket connections from this network',
        });
        client.disconnect();
        return;
      }
      throw e;
    }

    client.data = { userId, orgId, role, orgPlan };

    try {
      const ua = client.handshake.headers['user-agent'];
      await this.socketRegistry.enforceCapAndRegister(this.server, client, {
        userId,
        orgId,
        role,
        orgPlan,
        userAgent: typeof ua === 'string' ? ua : undefined,
      });
    } catch (err) {
      this.logger.error(
        `Socket registry failed for user ${userId}: ${(err as Error).message}`,
        err as Error,
      );
      this.metrics.connectionsRejectedTotal.inc({ reason: 'registry_error' });
      client.emit('error', { code: 'INTERNAL_ERROR' });
      client.disconnect();
      return;
    }

    client.use((_event, next) => {
      void this.socketRegistry.touchClientActivity(client);
      next();
    });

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

    client.on('channel:join', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      client.join(`channel:${data.channelId}`);
    });

    client.on('channel:leave', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      client.leave(`channel:${data.channelId}`);
    });

    client.on('project:join', (data: { projectId?: string }) => {
      if (!data?.projectId) return;
      client.join(`project:${data.projectId}`);
    });

    client.on('project:leave', (data: { projectId?: string }) => {
      if (!data?.projectId) return;
      client.leave(`project:${data.projectId}`);
    });

    client.on('message:read', (data: { channelId: string }) => {
      if (!data?.channelId) return;
      this.commClient.emit(NATS_PATTERNS.COMM.CHANNEL_MARK_READ, {
        userId,
        orgId,
        channelId: data.channelId,
      });
    });

    client.on(
      'screen-share:start',
      (data: { roomId: string; channelId: string }) => {
        if (!data?.roomId || !data?.channelId) return;
        this.server
          .to(`channel:${data.channelId}`)
          .emit('voice:screen_share_started', { userId, roomId: data.roomId });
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

    const durationMs = Date.now() - startedAt;
    this.metrics.observeConnect(durationMs, claims.cached);
    this.metrics.connectionsTotal.inc({ role });
    this.metrics.setActiveSockets(this.server?.sockets?.sockets?.size ?? 0);
    this.logger.log(
      `User ${userId} connected (cached=${claims.cached} in ${durationMs}ms)`,
    );
  }

  async handleDisconnect(client: Socket): Promise<void> {
    try {
      await this.socketRegistry.unregister(client);
    } catch (err) {
      this.logger.warn(
        `Socket unregister failed: ${(err as Error).message}`,
        err as Error,
      );
    }
    this.metrics.disconnectsTotal.inc();
    this.metrics.setActiveSockets(this.server?.sockets?.sockets?.size ?? 0);
  }

  afterInit(server: Server): void {
    this.server = server;
  }
}
