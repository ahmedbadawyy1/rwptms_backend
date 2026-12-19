import { ForbiddenException } from '@nestjs/common';
import { MeetingMetricsService } from './meeting-metrics.service';
import { MeetingMetricsController } from '../meeting-metrics.controller';
import type { Request } from 'express';

describe('MeetingMetricsService', () => {
  it('exposes the required meeting metric families', async () => {
    const metrics = new MeetingMetricsService();
    metrics.observeJoin('authenticated', 120);
    metrics.observeTimeToFirstMedia(340);
    metrics.incReconnects(2);
    metrics.incHostTransfer('host_left');
    metrics.incWebhookRejected('missing_raw_body');
    const body = await metrics.scrape();
    expect(body).toContain('meeting_join_duration_ms');
    expect(body).toContain('meeting_time_to_first_media_ms');
    expect(body).toContain('meeting_reconnect_total');
    expect(body).toContain('meeting_host_transfer_total');
    expect(body).toContain('meeting_webhook_rejected_total');
    expect(body).toContain('join_type="authenticated"');
    expect(body).toContain('reason="host_left"');
  });

  it('rejects metrics scrapes from public addresses', async () => {
    const metrics = new MeetingMetricsService();
    const controller = new MeetingMetricsController(metrics);
    await expect(
      controller.scrape({
        ip: '203.0.113.9',
        socket: { remoteAddress: '203.0.113.9' },
      } as Request),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows loopback scrapes', async () => {
    const metrics = new MeetingMetricsService();
    metrics.observeJoin('guest', 80);
    const controller = new MeetingMetricsController(metrics);
    const body = await controller.scrape({
      ip: '127.0.0.1',
      socket: { remoteAddress: '127.0.0.1' },
    } as Request);
    expect(body).toContain('meeting_join_duration_ms');
  });
});
