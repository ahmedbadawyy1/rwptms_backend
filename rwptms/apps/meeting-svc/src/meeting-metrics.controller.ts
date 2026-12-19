import {
  Controller,
  ForbiddenException,
  Get,
  Header,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { MeetingMetricsService } from './services/meeting-metrics.service';

function clientIp(req: Request): string {
  return (
    (typeof req.ip === 'string' && req.ip) ||
    req.socket?.remoteAddress ||
    ''
  );
}

function isInternalMetricsClient(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/, '');
  if (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized === 'localhost'
  ) {
    return true;
  }
  if (normalized.startsWith('10.')) return true;
  if (normalized.startsWith('192.168.')) return true;
  const match = /^172\.(\d+)\./.exec(normalized);
  if (match) {
    const second = Number(match[1]);
    return second >= 16 && second <= 31;
  }
  return false;
}

@Controller('metrics')
export class MeetingMetricsController {
  constructor(private readonly metrics: MeetingMetricsService) {}

  @Get()
  @Header('Content-Type', 'text/plain; version=0.0.4; charset=utf-8')
  async scrape(@Req() req: Request): Promise<string> {
    if (!isInternalMetricsClient(clientIp(req))) {
      throw new ForbiddenException('Metrics are internal only');
    }
    return this.metrics.scrape();
  }
}
