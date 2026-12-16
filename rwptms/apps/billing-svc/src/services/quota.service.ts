import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { OrgUsageSnapshot } from '../entities/org-usage-snapshot.entity';
import { OrgAddonPurchase } from '../entities/org-addon-purchase.entity';
import { BillingService } from './billing.service';

export type QuotaMetric =
  | 'seats'
  | 'projects'
  | 'storage_bytes'
  | 'collab.meetings.hours'
  | 'collab.voice.hours'
  | 'monitor.screenshots'
  | 'reports.exports'
  | 'integrations.webhooks';

export interface QuotaCheckResult {
  allowed: boolean;
  used: number;
  limit: number | null;
  metric: string;
  code?: string;
  policy?: 'block' | 'warn' | 'allow';
  warnThreshold?: boolean;
}

export interface UsageMetricView {
  used: number;
  limit: number | null;
  unit?: string;
  period?: string;
  available?: boolean;
}

export interface OrgUsageView {
  seats: UsageMetricView;
  projects: UsageMetricView;
  storage: {
    usedBytes: number;
    usedGb: number;
    limitGb: number | null;
    available: boolean;
  };
  features: Record<string, UsageMetricView>;
  plan: {
    slug: string;
    name: string;
    status: string;
    trialEndsAt: Date | null;
    currentPeriodStart: Date | null;
    currentPeriodEnd: Date | null;
  };
  /** Metering window for monthly feature quotas (UTC calendar month). */
  periodStart: Date;
  periodEnd: Date;
}

@Injectable()
export class QuotaService {
  private readonly logger = new Logger(QuotaService.name);

  constructor(
    @InjectRepository(OrgUsageSnapshot)
    private readonly usageRepo: Repository<OrgUsageSnapshot>,
    @InjectRepository(OrgAddonPurchase)
    private readonly addonRepo: Repository<OrgAddonPurchase>,
    private readonly billingService: BillingService,
    @Optional() @Inject('USER_SERVICE') private readonly userClient?: ClientProxy,
    @Optional() @Inject('PROJECT_SERVICE') private readonly projectClient?: ClientProxy,
    @Optional()
    @Inject('SCREENSHOT_SERVICE')
    private readonly screenshotClient?: ClientProxy,
    @Optional() @Inject('EVENT_CLIENT') private readonly eventClient?: ClientProxy,
  ) {}

  private currentPeriod(): { start: Date; end: Date } {
    const now = new Date();
    const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
    return { start, end };
  }

  async getLimits(orgId: string): Promise<Record<string, number | null>> {
    const ent = await this.billingService.getEntitlements(orgId);
    const limits: Record<string, number | null> = {
      seats: ent.maxUsers ?? ent.seatsPurchased ?? null,
      projects: ent.maxProjects,
      storage_bytes:
        ent.maxProjects !== undefined
          ? (await this.billingService.getSubscription(orgId))?.plan?.maxStorageGb != null
            ? ((await this.billingService.getSubscription(orgId))!.plan!.maxStorageGb! * 1024 * 1024 * 1024)
            : null
          : null,
    };

    const sub = await this.billingService.getSubscription(orgId);
    if (sub?.plan?.maxStorageGb != null) {
      limits.storage_bytes = sub.plan.maxStorageGb * 1024 * 1024 * 1024;
    }

    for (const f of ent.features) {
      if (f.limitValue != null) {
        const metric = this.featureKeyToMetric(f.key);
        if (metric) limits[metric] = f.limitValue;
      }
    }

    const addons = await this.addonRepo.find({ where: { orgId } });
    for (const a of addons) {
      if (!a.expiresAt || a.expiresAt > new Date()) {
        const cur = limits[a.metric] ?? 0;
        limits[a.metric] = cur != null ? cur + Number(a.quantityAdded) : Number(a.quantityAdded);
      }
    }

    return limits;
  }

  featureKeyToMetric(key: string): QuotaMetric | null {
    const map: Record<string, QuotaMetric> = {
      'collab.meetings': 'collab.meetings.hours',
      'collab.voice': 'collab.voice.hours',
      'monitor.screenshots': 'monitor.screenshots',
      'reports.exports': 'reports.exports',
      'integrations.webhooks': 'integrations.webhooks',
    };
    return map[key] ?? null;
  }

  async getSnapshotUsed(orgId: string, metric: string, periodStart?: Date | null): Promise<number> {
    const where: { orgId: string; metric: string; periodStart?: Date | null } = {
      orgId,
      metric,
    };
    if (periodStart !== undefined) where.periodStart = periodStart;

    const snap = await this.usageRepo.findOne({ where: where as never });
    return snap ? Number(snap.used) : 0;
  }

  async getUsage(orgId: string): Promise<OrgUsageView> {
    try {
      await this.reconcileOrg(orgId);
    } catch (err) {
      this.logger.warn(
        `getUsage reconcile skipped for ${orgId}: ${(err as Error).message}`,
      );
    }
    const ent = await this.billingService.getEntitlements(orgId);
    const limits = await this.getLimits(orgId);
    const { start, end } = this.currentPeriod();

    const seatsUsed = ent.seatsUsed;
    const seatLimit = limits.seats;

    let projectsUsed = await this.getSnapshotUsed(orgId, 'projects', null);
    if (this.projectClient) {
      try {
        const result = await firstValueFrom(
          this.projectClient.send(NATS_PATTERNS.PROJECT.COUNT_BY_ORG, { orgId }),
        );
        projectsUsed = result?.count ?? projectsUsed;
      } catch {
        /* use snapshot */
      }
    }

    const storageUsed = await this.getSnapshotUsed(orgId, 'storage_bytes', null);
    const storageLimitGb =
      (await this.billingService.getSubscription(orgId))?.plan?.maxStorageGb ?? null;

    const features: Record<string, UsageMetricView> = {};
    for (const f of ent.features) {
      const metric = this.featureKeyToMetric(f.key);
      if (!metric || f.limitValue == null) continue;
      const used = await this.getSnapshotUsed(orgId, metric, start);
      features[f.key] = {
        used,
        limit: f.limitValue,
        unit: metric.includes('hours') ? 'hours' : 'count',
        period: 'month',
        available: used < f.limitValue,
      };
    }

    return {
      seats: {
        used: seatsUsed,
        limit: seatLimit,
        purchased: ent.seatsPurchased,
        available: seatLimit == null || seatsUsed < seatLimit,
      } as UsageMetricView & { purchased?: number },
      projects: {
        used: projectsUsed,
        limit: limits.projects ?? null,
        available: limits.projects == null || projectsUsed < limits.projects,
      },
      storage: {
        usedBytes: storageUsed,
        usedGb:
          Math.round((storageUsed / (1024 * 1024 * 1024)) * 100) / 100,
        limitGb: storageLimitGb,
        available: storageLimitGb == null || storageUsed < storageLimitGb * 1024 * 1024 * 1024,
      },
      features,
      plan: {
        slug: ent.planSlug,
        name: ent.planSlug,
        status: ent.status,
        trialEndsAt: ent.trialEndsAt,
        currentPeriodStart: ent.currentPeriodStart,
        currentPeriodEnd: ent.currentPeriodEnd,
      },
      periodStart: start,
      periodEnd: end,
    };
  }

  async checkQuota(orgId: string, metric: string, delta = 0): Promise<QuotaCheckResult> {
    const limits = await this.getLimits(orgId);
    const limit = limits[metric] ?? null;
    const { start } = this.currentPeriod();
    const isMonthly = metric.includes('.') && !metric.endsWith('_bytes');
    const periodStart = isMonthly && metric !== 'projects' && metric !== 'storage_bytes' ? start : null;

    let used = await this.getSnapshotUsed(orgId, metric, periodStart);

    if (metric === 'seats') {
      const ent = await this.billingService.getEntitlements(orgId);
      used = ent.seatsUsed;
    } else if (metric === 'projects' && this.projectClient) {
      try {
        const result = await firstValueFrom(
          this.projectClient.send(NATS_PATTERNS.PROJECT.COUNT_BY_ORG, { orgId }),
        );
        used = result?.count ?? used;
      } catch {
        /* keep snapshot */
      }
    }

    if (limit == null) {
      return { allowed: true, used, limit: null, metric };
    }

    const projected = used + delta;
    const ratio = projected / limit;
    const policy = await this.getOveragePolicy(orgId, metric);

    if (projected > limit) {
      if (policy === 'allow') {
        return { allowed: true, used, limit, metric, policy };
      }
      return {
        allowed: false,
        used,
        limit,
        metric,
        code: this.metricToErrorCode(metric),
        policy,
      };
    }

    if (policy === 'warn' && ratio >= 0.8) {
      await this.emitThresholdAlert(orgId, metric, used, limit, 80);
      return { allowed: true, used, limit, metric, policy, warnThreshold: true };
    }

    if (ratio >= 1) {
      await this.emitThresholdAlert(orgId, metric, used, limit, 100);
    } else if (ratio >= 0.8) {
      await this.emitThresholdAlert(orgId, metric, used, limit, 80);
    }

    return { allowed: true, used, limit, metric, policy };
  }

  private metricToErrorCode(metric: string): string {
    if (metric === 'projects') return 'PROJECT_LIMIT_REACHED';
    if (metric === 'storage_bytes') return 'STORAGE_LIMIT_REACHED';
    if (metric === 'seats') return 'SEAT_LIMIT_REACHED';
    return 'FEATURE_LIMIT_REACHED';
  }

  private async getOveragePolicy(orgId: string, metric: string): Promise<'block' | 'warn' | 'allow'> {
    const ent = await this.billingService.getEntitlements(orgId);
    const featureKey = Object.entries({
      'collab.meetings.hours': 'collab.meetings',
      'collab.voice.hours': 'collab.voice',
      'monitor.screenshots': 'monitor.screenshots',
      'reports.exports': 'reports.exports',
      'integrations.webhooks': 'integrations.webhooks',
    }).find(([, m]) => m === metric)?.[0];

    if (!featureKey) return 'block';

    const sub = await this.billingService.getSubscription(orgId);
    if (!sub) return 'block';

    const pf = await this.billingService.getPlanFeaturePolicy(sub.planId, featureKey);
    return pf ?? 'block';
  }

  async recordUsage(orgId: string, metric: string, delta: number): Promise<void> {
    const { start, end } = this.currentPeriod();
    const isMonthly = metric.includes('.') && metric !== 'storage_bytes';
    const periodStart = isMonthly ? start : null;
    const periodEnd = isMonthly ? end : null;

    let snap = await this.usageRepo.findOne({
      where: { orgId, metric, periodStart: periodStart as never },
    });

    if (!snap) {
      snap = this.usageRepo.create({
        orgId,
        metric,
        used: '0',
        periodStart,
        periodEnd,
      });
    }

    snap.used = String(Number(snap.used) + delta);
    await this.usageRepo.save(snap);

    const limits = await this.getLimits(orgId);
    const limit = limits[metric];
    if (limit != null) {
      const used = Number(snap.used);
      const ratio = used / limit;
      if (ratio >= 1) await this.emitThresholdAlert(orgId, metric, used, limit, 100);
      else if (ratio >= 0.8) await this.emitThresholdAlert(orgId, metric, used, limit, 80);
    }
  }

  private async emitThresholdAlert(
    orgId: string,
    metric: string,
    used: number,
    limit: number,
    threshold: 80 | 100,
  ): Promise<void> {
    if (!this.eventClient) return;
    try {
      this.eventClient.emit('billing.usage_threshold', {
        orgId,
        metric,
        used,
        limit,
        thresholdPercent: threshold,
      });
    } catch (err) {
      this.logger.warn(`Failed to emit usage threshold: ${(err as Error).message}`);
    }
  }

  async reconcileOrg(orgId: string): Promise<void> {
    const ent = await this.billingService.getEntitlements(orgId);

    if (this.userClient) {
      try {
        const result = await firstValueFrom(
          this.userClient.send(NATS_PATTERNS.USER.COUNT_BY_ORG, { orgId }),
        );
        const count = result?.count ?? ent.seatsUsed;
        await this.billingService.syncSeatsUsed(orgId, count);
        await this.upsertSnapshot(orgId, 'seats', count, null, null);
      } catch (err) {
        this.logger.warn(`Reconcile seats failed for ${orgId}: ${(err as Error).message}`);
      }
    }

    if (this.projectClient) {
      try {
        const result = await firstValueFrom(
          this.projectClient.send(NATS_PATTERNS.PROJECT.COUNT_BY_ORG, { orgId }),
        );
        const count = result?.count ?? 0;
        await this.upsertSnapshot(orgId, 'projects', count, null, null);
      } catch (err) {
        this.logger.warn(`Reconcile projects failed for ${orgId}: ${(err as Error).message}`);
      }
    }

    if (this.screenshotClient) {
      try {
        const result = await firstValueFrom(
          this.screenshotClient.send(NATS_PATTERNS.SCREENSHOT.SUM_STORAGE_BYTES, {
            orgId,
            callerService: 'billing-svc',
          }),
        );
        const bytes = Number(result?.totalBytes ?? 0);
        await this.upsertSnapshot(orgId, 'storage_bytes', bytes, null, null);
      } catch (err) {
        this.logger.warn(
          `Reconcile storage failed for ${orgId}: ${(err as Error).message}`,
        );
      }
    }
  }

  private async upsertSnapshot(
    orgId: string,
    metric: string,
    used: number,
    periodStart: Date | null,
    periodEnd: Date | null,
  ): Promise<void> {
    let snap = await this.usageRepo.findOne({
      where: { orgId, metric, periodStart: periodStart as never },
    });
    if (!snap) {
      snap = this.usageRepo.create({ orgId, metric, used: String(used), periodStart, periodEnd });
    } else {
      snap.used = String(used);
    }
    await this.usageRepo.save(snap);
  }
}
