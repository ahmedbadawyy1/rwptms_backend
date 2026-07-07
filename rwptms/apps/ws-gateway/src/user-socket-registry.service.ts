import { Inject, Injectable, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { Server, Socket } from 'socket.io';
import { UserRole } from '@rwptms/shared';
import { WsMetricsService } from './metrics.service';

const SOCKET_SET_TTL_SEC = parseInt(
  process.env.WS_SOCKET_REGISTRY_TTL_SEC ?? '3600',
  10,
);
const META_TOUCH_MIN_MS = 30_000;

export function wsUserSocketsKey(userId: string): string {
  return `ws:sockets:${userId}`;
}

export function wsSocketMetaKey(socketId: string): string {
  return `ws:socketmeta:${socketId}`;
}

function connectionRateKey(clientIp: string, minuteBucket: number): string {
  return `ws:connrate:${clientIp}:${minuteBucket}`;
}

function parseCap(envVal: string | undefined, fallback: number): number {
  const n = parseInt(envVal ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function parseEnterprisePlanNames(): string[] {
  const raw =
    process.env.WS_ENTERPRISE_PLAN_NAMES ?? 'enterprise,enterprise_plus';
  return raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

/** Caps: standard employee 3, manager/admin 5, enterprise org plan 8 (env-tunable). */
export function resolveMaxSocketsForUser(
  role: UserRole,
  orgPlan: string | null | undefined,
): number {
  const standard = parseCap(process.env.WS_SOCKET_CAP_STANDARD, 3);
  const power = parseCap(process.env.WS_SOCKET_CAP_POWER, 5);
  const enterprise = parseCap(process.env.WS_SOCKET_CAP_ENTERPRISE, 8);
  const planNorm = (orgPlan ?? '').trim().toLowerCase();
  if (planNorm) {
    const enterpriseNames = parseEnterprisePlanNames();
    if (enterpriseNames.includes(planNorm)) {
      return enterprise;
    }
  }
  if (
    role === UserRole.MANAGER ||
    role === UserRole.ORG_ADMIN ||
    role === UserRole.SUPER_ADMIN
  ) {
    return power;
  }
  return standard;
}

export class SocketRateLimitError extends Error {
  constructor(public readonly limit: number) {
    super(`Connection rate limit exceeded (${limit}/min per IP)`);
    this.name = 'SocketRateLimitError';
  }
}

@Injectable()
export class UserSocketRegistryService {
  private readonly logger = new Logger(UserSocketRegistryService.name);

  constructor(
    @Inject('REDIS') private readonly redis: Redis,
    private readonly metrics: WsMetricsService,
  ) {}

  /**
   * Resolve the map of locally-connected sockets defensively. Depending on the
   * socket.io adapter/version, `server.sockets.sockets` may be undefined, so we
   * fall back to the default namespace before giving up.
   */
  private getLocalSockets(server: Server): Map<string, Socket> | undefined {
    const s = server as unknown as {
      sockets?: { sockets?: Map<string, Socket> };
      of?: (nsp: string) => { sockets?: Map<string, Socket> } | undefined;
    };
    return s?.sockets?.sockets ?? s?.of?.('/')?.sockets ?? undefined;
  }

  getClientIp(client: Socket): string {
    const xf = client.handshake.headers['x-forwarded-for'];
    const fromHeader =
      typeof xf === 'string'
        ? xf.split(',')[0]?.trim()
        : Array.isArray(xf)
          ? xf[0]
          : '';
    if (fromHeader) return fromHeader;
    return client.handshake.address || 'unknown';
  }

  /**
   * Best-effort per-IP budget for new authenticated socket handshakes (sliding minute bucket).
   */
  async assertIpConnectionBudget(clientIp: string): Promise<void> {
    const maxPerMin = parseCap(process.env.WS_SOCKET_IP_MAX_PER_MINUTE, 20);
    const bucket = Math.floor(Date.now() / 60_000);
    const key = connectionRateKey(clientIp, bucket);
    const n = await this.redis.incr(key);
    if (n === 1) {
      await this.redis.expire(key, 120);
    }
    if (n > maxPerMin) {
      throw new SocketRateLimitError(maxPerMin);
    }
  }

  /**
   * Prune stale Redis members, evict oldest live sockets if over cap, then register this socket.
   */
  async enforceCapAndRegister(
    server: Server,
    client: Socket,
    ctx: {
      userId: string;
      orgId: string;
      role: UserRole;
      orgPlan?: string | null;
      userAgent?: string;
    },
  ): Promise<{ maxSockets: number }> {
    const maxSockets = resolveMaxSocketsForUser(ctx.role, ctx.orgPlan);
    const setKey = wsUserSocketsKey(ctx.userId);
    const now = Date.now();

    const localSockets = this.getLocalSockets(server);
    const members = await this.redis.smembers(setKey);
    const alive: string[] = [];

    for (const sid of members) {
      // If we can't inspect local sockets, assume the member is alive rather
      // than pruning (and crashing) — worst case the cap check is lenient.
      if (!localSockets || localSockets.has(sid)) {
        alive.push(sid);
      } else {
        await this.redis.srem(setKey, sid);
        await this.redis.del(wsSocketMetaKey(sid));
      }
    }

    while (alive.length >= maxSockets) {
      const metas = await Promise.all(
        alive.map(async (socketId) => {
          const h = await this.redis.hgetall(wsSocketMetaKey(socketId));
          const connectedAt = parseInt(h.connectedAt ?? '0', 10) || 0;
          return { socketId, connectedAt };
        }),
      );
      metas.sort((a, b) => a.connectedAt - b.connectedAt);
      const victim = metas[0];
      if (!victim) {
        break;
      }
      const sock = localSockets?.get(victim.socketId);
      if (sock) {
        sock.emit('session_limit', {
          code: 'SOCKET_CAP_REACHED',
          message:
            'Too many active realtime sessions for this account; an older connection was closed.',
          maxSockets,
        });
        sock.disconnect(true);
        this.metrics.sessionLimitEvictionsTotal.inc();
        this.logger.log(
          `Evicted oldest socket ${victim.socketId} for user ${ctx.userId} (cap=${maxSockets})`,
        );
      }
      await this.redis.srem(setKey, victim.socketId);
      await this.redis.del(wsSocketMetaKey(victim.socketId));
      const idx = alive.indexOf(victim.socketId);
      if (idx >= 0) {
        alive.splice(idx, 1);
      }
    }

    await this.redis.sadd(setKey, client.id);
    await this.redis.expire(setKey, SOCKET_SET_TTL_SEC);

    const metaKey = wsSocketMetaKey(client.id);
    await this.redis.hset(metaKey, {
      userId: ctx.userId,
      orgId: ctx.orgId,
      connectedAt: String(now),
      lastSeen: String(now),
      userAgent: ctx.userAgent ?? '',
      role: ctx.role,
      ...(ctx.orgPlan != null && String(ctx.orgPlan).trim() !== ''
        ? { orgPlan: String(ctx.orgPlan).trim() }
        : {}),
    });
    await this.redis.expire(metaKey, SOCKET_SET_TTL_SEC);

    return { maxSockets };
  }

  async unregister(client: Socket): Promise<void> {
    const metaKey = wsSocketMetaKey(client.id);
    const userId = await this.redis.hget(metaKey, 'userId');
    if (userId) {
      await this.redis.srem(wsUserSocketsKey(userId), client.id);
    }
    await this.redis.del(metaKey);
  }

  async touchClientActivity(client: Socket): Promise<void> {
    const last = client.data._lastMetaTouch as number | undefined;
    const now = Date.now();
    if (last && now - last < META_TOUCH_MIN_MS) {
      return;
    }
    client.data._lastMetaTouch = now;

    const metaKey = wsSocketMetaKey(client.id);
    const userId = await this.redis.hget(metaKey, 'userId');
    await this.redis.hset(metaKey, 'lastSeen', String(now));
    await this.redis.expire(metaKey, SOCKET_SET_TTL_SEC);
    if (userId) {
      await this.redis.expire(wsUserSocketsKey(userId), SOCKET_SET_TTL_SEC);
    }
  }
}
