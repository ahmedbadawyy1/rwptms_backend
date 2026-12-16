import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import {
  NATS_PATTERNS,
  getCalendarDayUtcBounds,
  todayIsoDateInTimezone,
  assertNatsInternalCaller,
  secondsToHours,
} from '@rwptms/shared';
import { ActivityLog, AppClassification, AgentInstallation } from './entities';
import type { ActivityType, AppCategory } from './entities/activity-log.entity';
import type { Platform } from './entities/agent-installation.entity';
import { ClassifierService } from './services/classifier.service';
import { ActivityService } from './services/activity.service';
import { RecordValidatorService } from './services/record-validator.service';
import { assertOrgId } from './utils/assert-org-id';
import { applyStartedAtDateRange } from './utils/activity-date-range';
import { DateTime } from 'luxon';

const POLICY_CACHE_TTL = 300; // 5 min
const HEARTBEAT_TTL = 60;
const PRESENCE_META_TTL = 86_400;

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
  /** Browser tab URL when available (e.g. Safari/Chrome via AppleScript). */
  activeTabUrl?: string;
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
  currentApp?: string;
  activityType?: ActivityType;
  workSessionId?: string;
  activeTabUrl?: string;
};

type PresencePayload = {
  userId: string;
  orgId: string;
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
  /** IANA zone for calendar "today" and hourly buckets (default UTC). */
  timezone?: string;
};

type GetAppUsagePayload = {
  userId: string;
  orgId: string;
  targetUserId?: string;
  startDate?: string;
  endDate?: string;
  timezone?: string;
};

type CreateClassificationPayload = {
  userId: string;
  orgId: string;
  appName?: string;
  category?: string;
  /** PostgreSQL ILIKE pattern, e.g. `%Chrome%` to match OS names like `Google Chrome`. */
  matchPattern?: string | null;
};

type UpdateClassificationPayload = CreateClassificationPayload & { id: string };

type BulkClassificationItem = {
  appName?: string;
  category?: string;
  matchPattern?: string | null;
};

type BulkUpsertClassificationsPayload = {
  userId: string;
  orgId: string;
  items: BulkClassificationItem[];
};

type ResolveAppCategoriesPayload = {
  orgId: string;
  appNames: string[];
};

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
      del: (k: string) => Promise<number>;
    },
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private async touchLastSeen(userId: string): Promise<void> {
    try {
      await this.installationRepo.update(
        { userId, isActive: true },
        { lastSeenAt: new Date() },
      );
    } catch (err) {
      this.logger.warn(
        `Failed to update last_seen_at for ${userId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private emitAgentStopped(userId: string, orgId: string): void {
    this.emit('employee.status', {
      userId,
      orgId,
      status: 'offline',
      currentApp: null,
      agentRunning: false,
      lastHeartbeatAt: new Date().toISOString(),
    });
    this.emit('agent.stopped', { userId, orgId });
  }

  @MessagePattern(NATS_PATTERNS.AGENT.REGISTER)
  async register(@Payload() payload: RegisterPayload) {
    const orgId = assertOrgId(payload.orgId);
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
        organizationId: orgId,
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
    const orgId = assertOrgId(payload.orgId);
    const cacheKey = `policy:${orgId}`;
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
          .send(NATS_PATTERNS.ADMIN.GET_POLICY, { orgId })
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

  /** Sum active/idle seconds per work session in one query (manager dashboards, open sessions). */
  @MessagePattern(NATS_PATTERNS.AGENT.GET_SESSION_METRICS_BULK)
  async getSessionMetricsBulk(
    @Payload() payload: { workSessionIds?: string[] },
  ): Promise<{
    metrics: Record<string, { activeSecs: number; idleSecs: number }>;
  }> {
    const ids = [...new Set((payload.workSessionIds ?? []).filter(Boolean))];
    const metrics: Record<string, { activeSecs: number; idleSecs: number }> =
      {};
    for (const id of ids) {
      metrics[id] = { activeSecs: 0, idleSecs: 0 };
    }
    if (ids.length === 0) {
      return { metrics };
    }
    const rows = await this.activityRepo
      .createQueryBuilder('a')
      .select('a.work_session_id', 'workSessionId')
      .addSelect('a.activity_type', 'type')
      .addSelect('COALESCE(SUM(a.duration_secs), 0)', 'total')
      .where('a.work_session_id IN (:...ids)', { ids })
      .groupBy('a.work_session_id')
      .addGroupBy('a.activity_type')
      .getRawMany<{
        workSessionId: string;
        type: string;
        total: string;
      }>();
    for (const row of rows) {
      const wid = row.workSessionId;
      if (!metrics[wid]) metrics[wid] = { activeSecs: 0, idleSecs: 0 };
      const total = parseInt(row.total, 10) || 0;
      if (row.type === 'active') metrics[wid].activeSecs = total;
      else if (row.type === 'idle') metrics[wid].idleSecs = total;
    }
    return { metrics };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.SESSION_SYNC)
  async sessionSync(@Payload() payload: SessionSyncPayload) {
    assertOrgId(payload.orgId);
    const state = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, payload)
        .pipe(timeout(5000)),
    );
    return state;
  }

  @MessagePattern(NATS_PATTERNS.AGENT.ACTIVITY_BATCH)
  async activityBatch(@Payload() payload: ActivityBatchPayload) {
    const orgId = assertOrgId(payload.orgId);
    const validation = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
          userId: payload.userId,
          orgId,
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
      orgId,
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
      (r as { activeTabUrl?: string }).activeTabUrl =
        this.activityService.sanitizeActiveTabUrl(
          (r as { activeTabUrl?: string }).activeTabUrl,
        ) ?? undefined;
    }

    await this.classifier.classifyBatch(valid, orgId);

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
        organizationId: orgId,
        appName: r.appName,
        windowTitle: (r as { windowTitle?: string }).windowTitle ?? null,
        activeTabUrl: (r as { activeTabUrl?: string | null }).activeTabUrl ?? null,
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
      orgId,
      ...metrics,
    });

    return { accepted, rejected, errors: validationResult.errors };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.HEARTBEAT)
  async heartbeat(@Payload() payload: HeartbeatPayload) {
    const orgId = assertOrgId(payload.orgId);
    const tab = this.activityService.sanitizeActiveTabUrl(
      payload.activeTabUrl,
    );
    const ts = Date.now();
    const status = payload.activityType === 'idle' ? 'idle' : 'active';
    const currentApp =
      typeof payload.currentApp === 'string' && payload.currentApp.trim()
        ? payload.currentApp.trim()
        : null;
    const data = JSON.stringify({
      app: currentApp,
      status,
      ts,
      workSessionId: payload.workSessionId ?? null,
      activeTabUrl: tab,
    });
    await this.redis.setex(`heartbeat:${payload.userId}`, HEARTBEAT_TTL, data);
    await this.redis.setex(
      `agent_presence:${payload.userId}`,
      PRESENCE_META_TTL,
      JSON.stringify({ orgId, online: true, ts }),
    );
    await this.touchLastSeen(payload.userId);

    this.emit('employee.status', {
      userId: payload.userId,
      orgId,
      status,
      currentApp,
      agentRunning: true,
      lastHeartbeatAt: new Date(ts).toISOString(),
    });

    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.PRESENCE_OFFLINE)
  async presenceOffline(@Payload() payload: PresencePayload) {
    const orgId = assertOrgId(payload.orgId);
    await this.redis.del(`heartbeat:${payload.userId}`);
    await this.redis.setex(
      `agent_presence:${payload.userId}`,
      PRESENCE_META_TTL,
      JSON.stringify({ orgId, online: false, ts: Date.now() }),
    );
    await this.touchLastSeen(payload.userId);
    this.emitAgentStopped(payload.userId, orgId);
    return { ok: true, agentRunning: false };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.IS_ONLINE)
  async isOnline(@Payload() payload: PresencePayload) {
    const raw = await this.redis.get(`heartbeat:${payload.userId}`);
    if (!raw) return { online: false, lastHeartbeatAt: null };
    try {
      const h = JSON.parse(raw) as { ts?: number };
      return {
        online: true,
        lastHeartbeatAt: h.ts ? new Date(h.ts).toISOString() : new Date().toISOString(),
      };
    } catch {
      return { online: true, lastHeartbeatAt: null };
    }
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_ACTIVITY)
  async listActivity(@Payload() payload: ListActivityPayload) {
    const qb = this.activityRepo
      .createQueryBuilder('a')
      .where('a.organization_id = :orgId', { orgId: payload.orgId });
    const userId = payload.targetUserId ?? payload.userId;
    qb.andWhere('a.user_id = :userId', { userId });
    applyStartedAtDateRange(qb, 'a', payload.startDate, payload.endDate);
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
    const tz = payload.timezone?.trim() || 'UTC';
    const today = todayIsoDateInTimezone(tz);
    if (!today) return { byHour: {} };

    const { startUtc, endExclusiveUtc } = getCalendarDayUtcBounds(today, tz);
    const logs = await this.activityRepo
      .createQueryBuilder('a')
      .where('a.user_id = :userId', { userId: targetUserId })
      .andWhere('a.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('a.started_at >= :start', { start: startUtc })
      .andWhere('a.started_at < :end', { end: endExclusiveUtc })
      .orderBy('a.started_at', 'ASC')
      .getMany();

    const byHour: Record<string, ActivityLog[]> = {};
    for (const log of logs) {
      const dt = DateTime.fromJSDate(new Date(log.startedAt), {
        zone: 'utc',
      }).setZone(tz);
      if (dt.toISODate() !== today) continue;
      const key = dt.startOf('hour').toISO();
      if (!key) continue;
      if (!byHour[key]) byHour[key] = [];
      byHour[key].push(log);
    }
    return { byHour };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.GET_APP_USAGE)
  async getAppUsage(@Payload() payload: GetAppUsagePayload) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const tz = payload.timezone?.trim() || 'UTC';
    let startDate = payload.startDate;
    let endDate = payload.endDate;
    if (!startDate?.trim() && !endDate?.trim()) {
      const today = todayIsoDateInTimezone(tz);
      if (today) {
        startDate = today;
        endDate = today;
      }
    }
    const qb = this.activityRepo
      .createQueryBuilder('a')
      .select('a.app_name', 'appName')
      .addSelect('COALESCE(SUM(a.duration_secs), 0)', 'totalSecs')
      .where('a.user_id = :userId', { userId: targetUserId })
      .andWhere('a.organization_id = :orgId', { orgId: payload.orgId })
      .groupBy('a.app_name')
      .orderBy('COALESCE(SUM(a.duration_secs), 0)', 'DESC');
    applyStartedAtDateRange(qb, 'a', startDate, endDate);
    const rows = await qb.getRawMany<{ appName: string; totalSecs: string }>();
    return rows.map((r) => ({
      appName: r.appName,
      totalSecs: parseInt(r.totalSecs, 10) || 0,
    }));
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_SEEN_APP_NAMES)
  async listSeenAppNames(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    const orgId = assertOrgId(payload.orgId);
    const rows = await this.activityRepo
      .createQueryBuilder('a')
      .select('DISTINCT a.app_name', 'appName')
      .where('a.organization_id = :orgId', { orgId })
      .andWhere('a.app_name IS NOT NULL')
      .andWhere("TRIM(a.app_name) != ''")
      .orderBy('a.app_name', 'ASC')
      .getRawMany<{ appName: string }>();
    return rows.map((r) => r.appName);
  }

  @MessagePattern(NATS_PATTERNS.AGENT.LIST_UNCATEGORIZED_APPS)
  async listUncategorizedApps(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    const orgId = assertOrgId(payload.orgId);
    const weekStart = DateTime.utc().minus({ days: 7 }).toJSDate();
    const rows = await this.activityRepo
      .createQueryBuilder('a')
      .select('a.app_name', 'appName')
      .addSelect('COALESCE(SUM(a.duration_secs), 0)', 'totalSecs')
      .where('a.organization_id = :orgId', { orgId })
      .andWhere('a.started_at >= :weekStart', { weekStart })
      .groupBy('a.app_name')
      .orderBy('COALESCE(SUM(a.duration_secs), 0)', 'DESC')
      .getRawMany<{ appName: string; totalSecs: string }>();

    const out: Array<{ appName: string; usageHoursThisWeek: number }> = [];
    for (const row of rows) {
      const appName = row.appName?.trim();
      if (!appName) continue;
      const category = await this.classifier.classifyApp(orgId, appName);
      if (category !== 'uncategorized') continue;
      out.push({
        appName,
        usageHoursThisWeek: secondsToHours(row.totalSecs),
      });
    }
    return out;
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
    const matchPattern =
      payload.matchPattern === undefined
        ? undefined
        : payload.matchPattern === null
          ? null
          : payload.matchPattern.trim() || null;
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
      await this.classificationRepo.update(existing.id, {
        category,
        ...(matchPattern !== undefined && { matchPattern }),
      });
      await this.classifier.invalidateOrgCache(payload.orgId);
      return this.classificationRepo.findOne({ where: { id: existing.id } });
    }
    const rule = await this.classificationRepo.save(
      this.classificationRepo.create({
        organizationId: payload.orgId,
        appName,
        matchPattern: matchPattern ?? null,
        category,
        isGlobal: false,
        createdBy: payload.userId,
      }),
    );
    await this.classifier.invalidateOrgCache(payload.orgId);
    return rule;
  }

  @MessagePattern(NATS_PATTERNS.AGENT.BULK_UPSERT_CLASSIFICATIONS)
  async bulkUpsertClassifications(@Payload() payload: BulkUpsertClassificationsPayload) {
    const orgId = assertOrgId(payload.orgId);
    const items = payload.items ?? [];
    const out: AppClassification[] = [];
    for (const item of items) {
      const row = await this.createClassification({
        userId: payload.userId,
        orgId,
        appName: item.appName,
        category: item.category,
        matchPattern: item.matchPattern,
      });
      if (row) out.push(row);
    }
    return { count: out.length, items: out };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.RESOLVE_APP_CATEGORIES)
  async resolveAppCategories(@Payload() payload: ResolveAppCategoriesPayload) {
    const orgId = assertOrgId(payload.orgId);
    const names = [...new Set((payload.appNames ?? []).map((n) => n?.trim()).filter(Boolean))] as string[];
    const categories: Record<string, AppCategory> = {};
    for (const name of names) {
      categories[name] = await this.classifier.classifyApp(orgId, name);
    }
    return categories;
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
    if (payload.matchPattern !== undefined) {
      updates.matchPattern =
        payload.matchPattern === null
          ? null
          : payload.matchPattern.trim() || null;
    }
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

  @MessagePattern(NATS_PATTERNS.AGENT.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    const orgId = assertOrgId(payload.orgId);
    const [installations, activityLogs, classifications] = await Promise.all([
      this.installationRepo.find({ where: { organizationId: orgId } }),
      this.activityRepo.find({ where: { organizationId: orgId }, take: 5000 }),
      this.classificationRepo.find({ where: { organizationId: orgId } }),
    ]);
    return {
      installations,
      activityLogs,
      classifications,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.AGENT.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    const orgId = assertOrgId(payload.orgId);
    await this.activityRepo.delete({ organizationId: orgId });
    await this.installationRepo.delete({ organizationId: orgId });
    await this.classificationRepo.delete({ organizationId: orgId });
    return { deleted: true, orgId, mode: 'hard_delete' };
  }
}
