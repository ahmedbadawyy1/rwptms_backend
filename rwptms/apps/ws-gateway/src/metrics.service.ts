import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import {
  collectDefaultMetrics,
  Counter,
  Gauge,
  Histogram,
  Registry,
} from 'prom-client';

const HTTP_BUCKETS_MS = [1, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000];

@Injectable()
export class WsMetricsService implements OnModuleInit {
  private readonly logger = new Logger(WsMetricsService.name);
  readonly registry = new Registry();

  readonly connectionsTotal = new Counter({
    name: 'ws_connections_total',
    help: 'Total accepted Socket.IO connections (post-auth)',
    registers: [this.registry],
    labelNames: ['role'] as const,
  });

  readonly connectionsRejectedTotal = new Counter({
    name: 'ws_connections_rejected_total',
    help: 'Total rejected Socket.IO handshakes',
    registers: [this.registry],
    labelNames: ['reason'] as const,
  });

  readonly disconnectsTotal = new Counter({
    name: 'ws_disconnects_total',
    help: 'Total Socket.IO disconnects (any reason)',
    registers: [this.registry],
  });

  readonly sessionLimitEvictionsTotal = new Counter({
    name: 'ws_session_limit_evictions_total',
    help: 'Sockets evicted because user exceeded their per-user cap',
    registers: [this.registry],
  });

  readonly rateLimitedTotal = new Counter({
    name: 'ws_rate_limited_total',
    help: 'Handshakes rejected by per-IP rate limiter',
    registers: [this.registry],
  });

  readonly authCacheHitsTotal = new Counter({
    name: 'ws_auth_cache_hits_total',
    help: 'JWT validation served from local Redis cache',
    registers: [this.registry],
  });

  readonly authCacheMissesTotal = new Counter({
    name: 'ws_auth_cache_misses_total',
    help: 'JWT validation served by NATS round-trip to auth-svc',
    registers: [this.registry],
  });

  readonly activeSockets = new Gauge({
    name: 'ws_active_sockets',
    help: 'Current Socket.IO sockets connected to this instance',
    registers: [this.registry],
  });

  readonly connectDurationMs = new Histogram({
    name: 'ws_connect_duration_ms',
    help: 'Time taken to fully accept and register a Socket.IO connection',
    registers: [this.registry],
    labelNames: ['cached'] as const,
    buckets: HTTP_BUCKETS_MS,
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  onModuleInit(): void {
    this.logger.log('Prometheus metrics registered');
  }

  setActiveSockets(count: number): void {
    this.activeSockets.set(count);
  }

  observeConnect(durationMs: number, cached: boolean): void {
    this.connectDurationMs
      .labels({ cached: cached ? 'hit' : 'miss' })
      .observe(durationMs);
  }
}
