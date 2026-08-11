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

type PresenceMeta = {
  orgId?: string;
  online?: boolean;
  ts?: number;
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

    const seenUsers = new Set<string>();
    for (const installation of activeInstallations) {
      if (seenUsers.has(installation.userId)) continue;
      seenUsers.add(installation.userId);

      const heartbeatKey = `heartbeat:${installation.userId}`;
      const presenceKey = `agent_presence:${installation.userId}`;
      const [raw, presenceRaw] = await Promise.all([
        this.redis.get(heartbeatKey),
        this.redis.get(presenceKey),
      ]);

      let presence: PresenceMeta | null = null;
      if (presenceRaw) {
        try {
          presence = JSON.parse(presenceRaw) as PresenceMeta;
        } catch {
          presence = null;
        }
      }

      if (!raw && presence?.online) {
        await this.emitAgentStopped(installation, presence);
        continue;
      }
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

  private async emitAgentStopped(
    installation: AgentInstallation,
    presence: PresenceMeta,
  ): Promise<void> {
    const dedupeKey = `agent-stopped-emitted:${installation.userId}`;
    const already = await this.redis.get(dedupeKey);
    if (already) return;
    await this.redis.setex(dedupeKey, 120, '1');

    const orgId = presence.orgId?.trim() || installation.organizationId;
    await this.redis.setex(
      `agent_presence:${installation.userId}`,
      86_400,
      JSON.stringify({ orgId, online: false, ts: Date.now() }),
    );

    this.eventClient.emit('employee.status', {
      userId: installation.userId,
      orgId,
      status: 'offline',
      currentApp: null,
      agentRunning: false,
      lastHeartbeatAt: new Date().toISOString(),
    });
    this.eventClient.emit('agent.stopped', {
      userId: installation.userId,
      orgId,
    });
  }
}
