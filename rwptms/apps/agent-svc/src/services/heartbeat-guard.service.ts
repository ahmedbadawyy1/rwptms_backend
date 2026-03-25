import { Inject, Injectable } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentInstallation } from '../entities';

type HeartbeatState = {
  app?: string;
  status?: string;
  ts?: number;
  workSessionId?: string;
};

@Injectable()
export class HeartbeatGuardService {
  constructor(
    @InjectRepository(AgentInstallation)
    private readonly installationRepo: Repository<AgentInstallation>,
    @Inject('REDIS')
    private readonly redis: {
      get: (k: string) => Promise<string | null>;
      setex: (k: string, ttl: number, v: string) => Promise<'OK'>;
    },
    @Inject('EVENT_CLIENT')
    private readonly eventClient: {
      emit: (event: string, payload: Record<string, unknown>) => void;
    },
  ) {}

  @Cron('*/60 * * * * *')
  async checkHeartbeatGaps() {
    const activeInstallations = await this.installationRepo.find({
      where: { isActive: true },
      order: { lastSeenAt: 'DESC' },
    });

    for (const installation of activeInstallations) {
      const heartbeatKey = `heartbeat:${installation.userId}`;
      const raw = await this.redis.get(heartbeatKey);
      if (!raw) continue;

      let state: HeartbeatState;
      try {
        state = JSON.parse(raw) as HeartbeatState;
      } catch {
        continue;
      }

      const ts = state.ts ?? 0;
      if (!ts) continue;
      const gapSeconds = Math.floor((Date.now() - ts) / 1000);

      // Check only when agent previously reported active/idle (i.e. working session context)
      if (gapSeconds <= 90 || !['active', 'idle'].includes(state.status ?? ''))
        continue;

      const dedupeKey = `heartbeat-gap-reported:${installation.userId}:${Math.floor(Date.now() / 60_000)}`;
      const alreadyReported = await this.redis.get(dedupeKey);
      if (alreadyReported) continue;
      await this.redis.setex(dedupeKey, 120, '1');

      this.eventClient.emit('audit.log', {
        userId: installation.userId,
        orgId: installation.organizationId,
        method: 'HEARTBEAT_GUARD',
        path: 'agent.heartbeat.guard',
        statusCode: 422,
        timestamp: new Date().toISOString(),
        newValues: {
          type: 'HEARTBEAT_GAP',
          gapSeconds,
          sessionId: state.workSessionId ?? null,
          detail: `No heartbeat for ${gapSeconds}s during active/idle status`,
        },
      });

      this.eventClient.emit('heartbeat.gap', {
        userId: installation.userId,
        orgId: installation.organizationId,
        gapSeconds,
        sessionId: state.workSessionId ?? null,
      });
    }
  }
}
