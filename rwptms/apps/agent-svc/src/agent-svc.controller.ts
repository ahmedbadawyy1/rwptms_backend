import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ActivityLog, AppClassification, AgentInstallation } from './entities';
import type { ActivityType, AppCategory } from './entities/activity-log.entity';
import type { Platform } from './entities/agent-installation.entity';
import { ClassifierService } from './services/classifier.service';
import { ActivityService } from './services/activity.service';
import { RecordValidatorService } from './services/record-validator.service';
import { DateTime } from 'luxon';

const POLICY_CACHE_TTL = 300; // 5 min
const HEARTBEAT_TTL = 60;

type RegisterPayload = {
  userId: string;
  orgId: string;
  hostname?: string;
  agentVersion?: string;
  platform?: string;
  signingKeyHash?: string;
};

type GetConfigPayload = { userId: string; orgId: string };

type SessionSyncPayload = { userId: string; orgId: string };

type ActivityRecord = {
  appName: string;
  windowTitle?: string;
  activityType: ActivityType;
  startedAt: string;
  endedAt?: string;
  durationSecs?: number;
  sequenceNumber?: number;
  signature?: string;
};

type ActivityBatchPayload = {
  userId: string;
  orgId: string;
  workSessionId: string;
  agentTimestamp?: string;
  records: ActivityRecord[];
};

type HeartbeatPayload = {
  userId: string;
  orgId: string;
  currentApp: string;
  activityType: ActivityType;
  workSessionId?: string;
};

type ListActivityPayload = {
  userId: string;
  orgId: string;
  page?: number;
  limit?: number;
  targetUserId?: string;
  startDate?: string;
  endDate?: string;
  appName?: string;
  category?: string;
};

type GetTodayActivityPayload = {
  userId: string;
  orgId: string;
  targetUserId?: string;
};

type GetAppUsagePayload = {
  userId: string;
  orgId: string;
  targetUserId?: string;
  startDate?: string;
  endDate?: string;
};

type CreateClassificationPayload = {
  userId: string;
  orgId: string;
  appName?: string;
  category?: string;
};

type UpdateClassificationPayload = CreateClassificationPayload & { id: string };

type DeleteClassificationPayload = {
  userId: string;
  orgId: string;
  id: string;
};

@Controller()
export class AgentSvcController {
  private readonly logger = new Logger(AgentSvcController.name);

  constructor(
    @InjectRepository(ActivityLog)
    private readonly activityRepo: Repository<ActivityLog>,
    @InjectRepository(AppClassification)
    private readonly classificationRepo: Repository<AppClassification>,
    @InjectRepository(AgentInstallation)
    private readonly installationRepo: Repository<AgentInstallation>,
    private readonly classifier: ClassifierService,
    private readonly activityService: ActivityService,
    private readonly recordValidator: RecordValidatorService,
    @Inject('REDIS')
    private readonly redis: {
      get: (k: string) => Promise<string | null>;
      setex: (k: string, ttl: number, v: string) => Promise<'OK'>;
    },
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  @MessagePattern(NATS_PATTERNS.AGENT.REGISTER)
  async register(@Payload() payload: RegisterPayload) {
    const hostname = payload.hostname ?? 'unknown';
    const platform = this.normalizePlatform(payload.platform);
    const existing = await this.installationRepo.findOne({
      where: { userId: payload.userId, hostname },
    });
    const now = new Date();
    if (existing) {
      await this.installationRepo.update(existing.id, {
        agentVersion: payload.agentVersion ?? existing.agentVersion,
        platform,
        signingKeyHash:
          payload.signingKeyHash ?? existing.signingKeyHash ?? null,
        lastSeenAt: now,
        isActive: true,
      });
      return this.installationRepo.findOne({ where: { id: existing.id } });
    }
    const inst = await this.installationRepo.save(
      this.installationRepo.create({
        userId: payload.userId,
        organizationId: payload.orgId,
        platform,
        agentVersion: payload.agentVersion ?? null,
        signingKeyHash: payload.signingKeyHash ?? null,
        hostname,
        firstSeenAt: now,
        lastSeenAt: now,
        isActive: true,
      }),
    );
    return inst;
  }

  @MessagePattern(NATS_PATTERNS.AGENT.GET_CONFIG)
  async getConfig(@Payload() payload: GetConfigPayload) {
    const cacheKey = `policy:${payload.orgId}`;
    const cached = await this.redis.get(cacheKey);
    if (cached != null) {
      try {
        return JSON.parse(cached) as Record<string, unknown>;
      } catch {
        // invalid json, fetch fresh
      }
    }
    try {
      const config = await firstValueFrom(
        this.adminClient
          .send(NATS_PATTERNS.ADMIN.GET_POLICY, { orgId: payload.orgId })
          .pipe(
            timeout(5000),
            catchError(() => of({})),
          ),
      );
      const toCache = config && typeof config === 'object' ? config : {};
      await this.redis.setex(
        cacheKey,
        POLICY_CACHE_TTL,
        JSON.stringify(toCache),
      );
      return toCache;
    } catch {
      return {};
    }
  }

  @MessagePattern(NATS_PATTERNS.AGENT.GET_SESSION_METRICS)
  async getSessionMetrics(@Payload() payload: { workSessionId: string }) {
    const result = await this.activityRepo
      .createQueryBuilder('a')
      .select('a.activity_type', 'type')
      .addSelect('COALESCE(SUM(a.duration_secs), 0)', 'total')
      .where('a.work_session_id = :workSessionId', {
        workSessionId: payload.workSessionId,
      })
      .groupBy('a.activity_type')
      .getRawMany<{ type: string; total: string }>();

    let activeSecs = 0;
    let idleSecs = 0;
    for (const row of result) {
      const total = parseInt(row.total, 10) || 0;
      if (row.type === 'active') activeSecs = total;
      else if (row.type === 'idle') idleSecs = total;
    }
    return { activeSecs, idleSecs };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.SESSION_SYNC)
  async sessionSync(@Payload() payload: SessionSyncPayload) {
    const state = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, payload)
        .pipe(timeout(5000)),
    );
    return state;
  }

  @MessagePattern(NATS_PATTERNS.AGENT.ACTIVITY_BATCH)
  async activityBatch(@Payload() payload: ActivityBatchPayload) {
    const validation = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
          userId: payload.userId,
          orgId: payload.orgId,
        })
        .pipe(timeout(5000)),
    );
    if (!validation?.active) {
      throw new RpcException({
        code: 'SESSION_NOT_ACTIVE',
        message: 'No active work session. Check in first.',
      });
    }

    const records = payload.records ?? [];
    const validationResult = await this.recordValidator.validateBatch({
      userId: payload.userId,
      orgId: payload.orgId,
      workSessionId: payload.workSessionId,
      agentTimestamp: payload.agentTimestamp,
      records,
    });
    const acceptedRecords = validationResult.validRecords;
    const valid: Array<ActivityRecord & { appCategory?: AppCategory }> = [];
    for (const r of acceptedRecords) {
      if (!r?.appName || !r?.activityType || !r?.startedAt) continue;
      const started = new Date(r.startedAt);
      if (isNaN(started.getTime())) continue;
      valid.push({ ...r, appCategory: undefined });
    }

    for (const r of valid) {
      (r as { windowTitle?: string }).windowTitle =
        this.activityService.sanitizeWindowTitle(r.windowTitle) ?? undefined;
    }

    await this.classifier.classifyBatch(valid, payload.orgId);

    const toInsert = valid.map((r) => {
      const started = new Date(r.startedAt);
      const ended = r.endedAt ? new Date(r.endedAt) : null;
      let durationSecs = r.durationSecs ?? null;
      if (durationSecs == null && ended && !isNaN(ended.getTime())) {
        durationSecs = Math.floor((ended.getTime() - started.getTime()) / 1000);
      }
      return this.activityRepo.create({
        userId: payload.userId,
        workSessionId: payload.workSessionId,
        organizationId: payload.orgId,
        appName: r.appName,
        windowTitle: (r as { windowTitle?: string }).windowTitle ?? null,
        activityType: r.activityType,
        appCategory:
          (r as { appCategory?: AppCategory }).appCategory ?? 'uncategorized',
        startedAt: started,
        endedAt: ended,
        durationSecs,
        recordedAt: new Date(),
      });
    });

    const accepted = valid.length;
    const rejected = records.length - valid.length;
    if (toInsert.length > 0) {
      await this.activityRepo
        .createQueryBuilder()
        .insert()
        .into(ActivityLog)
        .values(toInsert)
        .orIgnore()
        .execute();
    }

    const metrics = await this.getSessionMetrics({
      workSessionId: payload.workSessionId,
    });
    this.emit('session.metrics.update', {
      workSessionId: payload.workSessionId,
      userId: payload.userId,
      orgId: payload.orgId,
      ...metrics,
    });

    return { accepted, rejected, errors: validationResult.errors };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.HEARTBEAT)
  async heartbeat(@Payload() payload: HeartbeatPayload) {
    const data = JSON.stringify({
      app: payload.currentApp,
      status: payload.activityType,
      ts: Date.now(),
      workSessionId: payload.workSessionId ?? null,
    });
    await this.redis.setex(`heartbeat:${payload.userId}`, HEARTBEAT_TTL, data);

    this.emit('employee.status', {
      userId: payload.userId,
      orgId: payload.orgId,
      status: payload.activityType,
      currentApp: payload.currentApp,
    });

    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_ACTIVITY)
  async listActivity(@Payload() payload: ListActivityPayload) {
    const qb = this.activityRepo
      .createQueryBuilder('a')
      .where('a.organization_id = :orgId', { orgId: payload.orgId });
    const userId = payload.targetUserId ?? payload.userId;
    qb.andWhere('a.user_id = :userId', { userId });
    if (payload.startDate) {
      qb.andWhere('a.started_at >= :start', { start: payload.startDate });
    }
    if (payload.endDate) {
      qb.andWhere('a.started_at <= :end', { end: payload.endDate });
    }
    if (payload.appName) {
      qb.andWhere('a.app_name = :appName', { appName: payload.appName });
    }
    if (payload.category) {
      qb.andWhere('a.app_category = :category', { category: payload.category });
    }
    qb.orderBy('a.started_at', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.GET_TODAY_ACTIVITY)
  async getTodayActivity(@Payload() payload: GetTodayActivityPayload) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const tz = 'UTC';
    const today = DateTime.now().setZone(tz).toISODate();
    if (!today) return { byHour: {} };

    const nextDay = DateTime.fromISO(today, { zone: tz })
      .plus({ days: 1 })
      .toISODate();
    const logs = await this.activityRepo
      .createQueryBuilder('a')
      .where('a.user_id = :userId', { userId: targetUserId })
      .andWhere('a.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('a.started_at >= :start', { start: `${today}T00:00:00.000Z` })
      .andWhere('a.started_at < :end', { end: `${nextDay}T00:00:00.000Z` })
      .orderBy('a.started_at', 'ASC')
      .getMany();

    const byHour: Record<string, ActivityLog[]> = {};
    for (const log of logs) {
      const d = new Date(log.startedAt);
      const dateStr = d.toISOString().slice(0, 10);
      if (dateStr !== today) continue;
      const hour = d.getUTCHours().toString().padStart(2, '0');
      const key = `${dateStr}T${hour}:00:00.000Z`;
      if (!byHour[key]) byHour[key] = [];
      byHour[key].push(log);
    }
    return { byHour };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.GET_APP_USAGE)
  async getAppUsage(@Payload() payload: GetAppUsagePayload) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const qb = this.activityRepo
      .createQueryBuilder('a')
      .select('a.app_name', 'appName')
      .addSelect('COALESCE(SUM(a.duration_secs), 0)', 'totalSecs')
      .where('a.user_id = :userId', { userId: targetUserId })
      .andWhere('a.organization_id = :orgId', { orgId: payload.orgId })
      .groupBy('a.app_name')
      .orderBy('totalSecs', 'DESC');
    if (payload.startDate) {
      qb.andWhere('a.started_at >= :start', { start: payload.startDate });
    }
    if (payload.endDate) {
      qb.andWhere('a.started_at <= :end', { end: payload.endDate });
    }
    const rows = await qb.getRawMany<{ appName: string; totalSecs: string }>();
    return rows.map((r) => ({
      appName: r.appName,
      totalSecs: parseInt(r.totalSecs, 10) || 0,
    }));
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_CLASSIFICATIONS)
  async listClassifications(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    const globals = await this.classificationRepo.find({
      where: { organizationId: IsNull(), isGlobal: true },
      order: { appName: 'ASC' },
    });
    const orgRules = await this.classificationRepo.find({
      where: { organizationId: payload.orgId },
      order: { appName: 'ASC' },
    });
    const merged = new Map<string, AppClassification>();
    for (const g of globals) merged.set(g.appName, g);
    for (const o of orgRules) merged.set(o.appName, o);
    return Array.from(merged.values());
  }

  @MessagePattern(NATS_PATTERNS.AGENT.CREATE_CLASSIFICATION)
  async createClassification(@Payload() payload: CreateClassificationPayload) {
    const appName = payload.appName?.trim();
    const category = (payload.category ?? 'uncategorized') as AppCategory;
    if (!appName) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'appName required',
      });
    }
    const existing = await this.classificationRepo.findOne({
      where: { organizationId: payload.orgId, appName },
    });
    if (existing) {
      await this.classificationRepo.update(existing.id, { category });
      await this.classifier.invalidateOrgCache(payload.orgId);
      return this.classificationRepo.findOne({ where: { id: existing.id } });
    }
    const rule = await this.classificationRepo.save(
      this.classificationRepo.create({
        organizationId: payload.orgId,
        appName,
        category,
        isGlobal: false,
        createdBy: payload.userId,
      }),
    );
    await this.classifier.invalidateOrgCache(payload.orgId);
    return rule;
  }

  @MessagePattern(NATS_PATTERNS.AGENT.UPDATE_CLASSIFICATION)
  async updateClassification(@Payload() payload: UpdateClassificationPayload) {
    const rule = await this.classificationRepo.findOne({
      where: { id: payload.id },
    });
    if (!rule) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Classification not found',
      });
    }
    const updates: Partial<AppClassification> = {};
    if (payload.category != null)
      updates.category = payload.category as AppCategory;
    if (payload.appName != null) updates.appName = payload.appName;
    if (Object.keys(updates).length > 0) {
      await this.classificationRepo.update(payload.id, updates);
      await this.classifier.invalidateOrgCache(payload.orgId);
    }
    return this.classificationRepo.findOne({ where: { id: payload.id } });
  }

  @MessagePattern(NATS_PATTERNS.AGENT.DELETE_CLASSIFICATION)
  async deleteClassification(@Payload() payload: DeleteClassificationPayload) {
    const rule = await this.classificationRepo.findOne({
      where: { id: payload.id },
    });
    if (!rule) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Classification not found',
      });
    }
    await this.classificationRepo.delete(payload.id);
    await this.classifier.invalidateOrgCache(payload.orgId);
    return { deleted: true };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_INSTALLATIONS_FOR_ORG)
  async listInstallationsForOrg(@Payload() payload: { orgId: string }) {
    return this.installationRepo.find({
      where: { organizationId: payload.orgId },
      order: { lastSeenAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.AGENT.DEREGISTER_INSTALLATION)
  async deregisterInstallation(
    @Payload() payload: { id: string; orgId: string },
  ) {
    const inst = await this.installationRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!inst) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Agent installation not found',
      });
    }
    await this.installationRepo.update(payload.id, { isActive: false });
    this.eventClient.emit('agent.deregistered', {
      installationId: payload.id,
      orgId: payload.orgId,
      userId: inst.userId,
    });
    return { success: true };
  }

  private normalizePlatform(p?: string): Platform {
    const s = (p ?? '').toLowerCase();
    if (s.includes('win')) return 'windows';
    if (s.includes('mac') || s.includes('darwin')) return 'macos';
    if (s.includes('linux')) return 'linux';
    return 'linux';
  }
}
