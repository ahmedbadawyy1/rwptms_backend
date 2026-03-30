import { Inject, Injectable } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { createHmac, timingSafeEqual } from 'crypto';
import { Repository } from 'typeorm';
import { InjectRepository } from '@nestjs/typeorm';
import { AgentInstallation } from '../entities/agent-installation.entity';
import { assertOrgId } from '../utils/assert-org-id';

type ActivityRecord = {
  appName: string;
  windowTitle?: string;
  activeTabUrl?: string;
  activityType: 'active' | 'idle';
  startedAt: string;
  endedAt?: string;
  durationSecs?: number;
  sequenceNumber?: number;
  signature?: string;
};

export type ActivityBatchPayload = {
  userId: string;
  orgId: string;
  workSessionId: string;
  agentTimestamp?: string;
  records: ActivityRecord[];
};

export type ValidationResult = {
  accepted: number;
  rejected: number;
  errors: string[];
  validRecords: ActivityRecord[];
};

@Injectable()
export class RecordValidatorService {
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

  async validateBatch(
    payload: ActivityBatchPayload,
  ): Promise<ValidationResult> {
    const orgId = assertOrgId(payload.orgId);
    const installation = await this.installationRepo.findOne({
      where: {
        userId: payload.userId,
        organizationId: orgId,
        isActive: true,
      },
      order: { lastSeenAt: 'DESC' },
    });
    if (!installation) {
      throw new RpcException({
        code: 'AGENT_NOT_REGISTERED',
        message: 'Agent installation not found',
      });
    }

    if (payload.agentTimestamp) {
      const agentTime = new Date(payload.agentTimestamp).getTime();
      if (!isNaN(agentTime)) {
        const driftMs = Math.abs(agentTime - Date.now());
        if (driftMs > 60_000) {
          await this.flagTamper(
            payload.userId,
            orgId,
            'CLOCK_DRIFT',
            `drift=${driftMs}ms exceeds 60s`,
          );
          throw new RpcException({
            code: 'CLOCK_DRIFT_EXCEEDED',
            message: 'Agent clock drift exceeded 60 seconds',
          });
        }
      }
    }

    const errors: string[] = [];
    const validRecords: ActivityRecord[] = [];
    let expectedSeq = await this.getLastSequenceNumber(
      payload.userId,
      payload.workSessionId,
    );
    // We expect strictly increasing sequence numbers per (userId, workSessionId).
    // However, the agent may retry the same batch on network timeouts. Those
    // retries should be treated as idempotent no-ops rather than tampering.
    if (expectedSeq > 0) expectedSeq += 1;

    const signingKey =
      installation.signingKeyHash ??
      process.env.AGENT_RECORD_SIGNING_KEY ??
      null;

    for (const record of payload.records ?? []) {
      let rejected = false;
      const seq = record.sequenceNumber;

      if (seq != null) {
        if (expectedSeq === 0) {
          expectedSeq = seq;
        }
        if (seq !== expectedSeq) {
          if (seq < expectedSeq) {
            // Duplicate (retry or re-send). Accept as idempotent: it will be ignored
            // by the DB insert (unique constraint + OR IGNORE) if already stored.
            // Do not flag tamper and do not advance expectedSeq.
          } else {
            const type = 'SEQUENCE_GAP';
            await this.flagTamper(
              payload.userId,
              orgId,
              type,
              `expected=${expectedSeq} got=${seq} workSessionId=${payload.workSessionId}`,
            );
            errors.push(`${type}: seq=${seq}`);
            rejected = true;
          }
        } else {
          expectedSeq += 1;
        }
      }

      const startedAtMs = new Date(record.startedAt).getTime();
      const endedAtMs = record.endedAt
        ? new Date(record.endedAt).getTime()
        : null;
      if (
        !isNaN(startedAtMs) &&
        endedAtMs != null &&
        !isNaN(endedAtMs) &&
        startedAtMs >= endedAtMs
      ) {
        errors.push(`INVALID_TIMESTAMPS: seq=${seq ?? 'n/a'}`);
        await this.flagTamper(
          payload.userId,
          orgId,
          'INVALID_TIMESTAMPS',
          `startedAt=${record.startedAt} endedAt=${record.endedAt}`,
        );
        rejected = true;
      }
      if (!isNaN(startedAtMs) && startedAtMs > Date.now() + 60_000) {
        errors.push(`FUTURE_TIMESTAMP: seq=${seq ?? 'n/a'}`);
        await this.flagTamper(
          payload.userId,
          orgId,
          'FUTURE_TIMESTAMP',
          `startedAt=${record.startedAt}`,
        );
        rejected = true;
      }

      if (record.durationSecs != null) {
        if (record.durationSecs > 3600) {
          errors.push(
            `DURATION_TOO_LONG: seq=${seq ?? 'n/a'} dur=${record.durationSecs}s`,
          );
          rejected = true;
        }
        if (
          record.endedAt &&
          endedAtMs != null &&
          !isNaN(endedAtMs) &&
          !isNaN(startedAtMs)
        ) {
          const computed = Math.floor((endedAtMs - startedAtMs) / 1000);
          if (Math.abs(computed - record.durationSecs) > 5) {
            errors.push(`DURATION_MISMATCH: seq=${seq ?? 'n/a'}`);
            await this.flagTamper(
              payload.userId,
              orgId,
              'DURATION_MISMATCH',
              `claimed=${record.durationSecs}s computed=${computed}s`,
            );
            rejected = true;
          }
        }
      }

      if (signingKey && seq != null) {
        if (!record.signature) {
          errors.push(`MISSING_SIGNATURE: seq=${seq}`);
          rejected = true;
        } else {
          const expectedSig = this.computeExpectedSignature(
            {
              ...record,
              userId: payload.userId,
              workSessionId: payload.workSessionId,
            },
            signingKey,
          );
          const provided = Buffer.from(record.signature, 'hex');
          const expected = Buffer.from(expectedSig, 'hex');
          const sigValid =
            provided.length === expected.length &&
            timingSafeEqual(provided, expected);
          if (!sigValid) {
            await this.flagTamper(
              payload.userId,
              orgId,
              'INVALID_SIGNATURE',
              `seq=${seq} app=${record.appName}`,
            );
            errors.push(`INVALID_SIGNATURE: seq=${seq}`);
            rejected = true;
          }
        }
      }

      if (!rejected) {
        validRecords.push(record);
      }
    }

    const maxSeq = validRecords.reduce(
      (max, r) =>
        r.sequenceNumber != null && r.sequenceNumber > max
          ? r.sequenceNumber
          : max,
      0,
    );
    if (maxSeq > 0) {
      await this.setLastSequenceNumber(
        payload.userId,
        payload.workSessionId,
        maxSeq,
      );
    }

    return {
      accepted: validRecords.length,
      rejected: (payload.records?.length ?? 0) - validRecords.length,
      errors,
      validRecords,
    };
  }

  private computeExpectedSignature(
    record: ActivityRecord & { userId: string; workSessionId: string },
    signingKey: string,
  ): string {
    const payload = [
      record.userId,
      record.workSessionId,
      record.appName,
      record.activityType,
      record.startedAt,
      record.endedAt ?? 'null',
      record.durationSecs?.toString() ?? 'null',
      record.sequenceNumber?.toString() ?? 'null',
    ].join('|');
    return createHmac('sha256', signingKey).update(payload).digest('hex');
  }

  private async getLastSequenceNumber(
    userId: string,
    workSessionId: string,
  ): Promise<number> {
    const key = `activity-seq:${userId}:${workSessionId}`;
    const cached = await this.redis.get(key);
    if (cached != null) {
      const n = Number(cached);
      if (!isNaN(n)) return n;
    }
    return 0;
  }

  private async setLastSequenceNumber(
    userId: string,
    workSessionId: string,
    seq: number,
  ): Promise<void> {
    const key = `activity-seq:${userId}:${workSessionId}`;
    await this.redis.setex(key, 86_400, String(seq));
  }

  private async flagTamper(
    userId: string,
    orgId: string,
    type: string,
    detail: string,
  ): Promise<void> {
    this.eventClient.emit('audit.log', {
      userId,
      orgId,
      method: 'AGENT_VALIDATION',
      path: 'agent.activity.batch',
      statusCode: 422,
      timestamp: new Date().toISOString(),
      newValues: { type, detail, detectedAt: new Date().toISOString() },
    });
    this.eventClient.emit('tamper.detected', { userId, orgId, type, detail });
  }
}
