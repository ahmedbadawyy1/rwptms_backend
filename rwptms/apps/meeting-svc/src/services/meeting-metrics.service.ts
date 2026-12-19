import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Counter, Histogram, Registry } from 'prom-client';

const JOIN_BUCKETS_MS = [
  25, 50, 100, 250, 500, 1000, 2500, 5000, 10000,
];
const TTFM_BUCKETS_MS = [
  50, 100, 250, 500, 1000, 2000, 4000, 8000, 15000,
];

@Injectable()
export class MeetingMetricsService implements OnModuleInit {
  private readonly logger = new Logger(MeetingMetricsService.name);
  readonly registry = new Registry();

  readonly joinDurationMs = new Histogram({
    name: 'meeting_join_duration_ms',
    help: 'Meeting join duration in milliseconds',
    registers: [this.registry],
    labelNames: ['join_type'] as const,
    buckets: JOIN_BUCKETS_MS,
  });

  readonly timeToFirstMediaMs = new Histogram({
    name: 'meeting_time_to_first_media_ms',
    help: 'Client-reported time to first media in milliseconds',
    registers: [this.registry],
    buckets: TTFM_BUCKETS_MS,
  });

  readonly reconnectTotal = new Counter({
    name: 'meeting_reconnect_total',
    help: 'Client-reported LiveKit reconnects',
    registers: [this.registry],
  });

  readonly hostTransferTotal = new Counter({
    name: 'meeting_host_transfer_total',
    help: 'Host transfers by reason',
    registers: [this.registry],
    labelNames: ['reason'] as const,
  });

  readonly webhookRejectedTotal = new Counter({
    name: 'meeting_webhook_rejected_total',
    help: 'LiveKit webhook requests rejected for missing or invalid signatures',
    registers: [this.registry],
    labelNames: ['reason'] as const,
  });

  onModuleInit(): void {
    this.logger.log('Meeting Prometheus metrics registered');
  }

  observeJoin(joinType: string, durationMs: number): void {
    this.joinDurationMs.labels({ join_type: joinType }).observe(durationMs);
  }

  observeTimeToFirstMedia(ttfmMs: number): void {
    this.timeToFirstMediaMs.observe(ttfmMs);
  }

  incReconnects(count: number): void {
    if (count > 0) this.reconnectTotal.inc(count);
  }

  incHostTransfer(reason: string): void {
    this.hostTransferTotal.labels({ reason }).inc();
  }

  incWebhookRejected(reason: string): void {
    const label = reason.trim().slice(0, 64) || 'rejected';
    this.webhookRejectedTotal.labels({ reason: label }).inc();
  }

  scrape(): Promise<string> {
    return this.registry.metrics();
  }
}
