import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import {
  ProductivityPrivacySetting,
  type ProductivityPrivacyMode,
} from '../entities/productivity-privacy-setting.entity';

@Injectable()
export class TimeIntelligenceService {
  private readonly logger = new Logger(TimeIntelligenceService.name);

  constructor(
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @InjectRepository(ProductivityPrivacySetting)
    private readonly privacyRepo: Repository<ProductivityPrivacySetting>,
  ) {}

  private canManage(authRole?: string): boolean {
    return ['manager', 'org_admin', 'super_admin'].includes(
      (authRole ?? '').trim().toLowerCase(),
    );
  }

  async getPrivacy(orgId: string): Promise<{
    organizationId: string;
    mode: ProductivityPrivacyMode;
  }> {
    let row = await this.privacyRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!row) {
      row = await this.privacyRepo.save(
        this.privacyRepo.create({
          organizationId: orgId,
          mode: 'full',
        }),
      );
    }
    return { organizationId: orgId, mode: row.mode };
  }

  async updatePrivacy(
    orgId: string,
    authRole: string | undefined,
    mode: ProductivityPrivacyMode,
  ): Promise<{ organizationId: string; mode: ProductivityPrivacyMode }> {
    if ((authRole ?? '').trim().toLowerCase() !== 'org_admin' &&
        (authRole ?? '').trim().toLowerCase() !== 'super_admin') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only org admins can update productivity privacy',
      });
    }
    if (!['full', 'aggregate', 'off'].includes(mode)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'mode must be full|aggregate|off',
      });
    }
    let row = await this.privacyRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!row) {
      row = this.privacyRepo.create({ organizationId: orgId, mode });
    } else {
      row.mode = mode;
    }
    await this.privacyRepo.save(row);
    return { organizationId: orgId, mode: row.mode };
  }

  private pickRate(
    rates: Array<{
      userId: string | null;
      hourlyRateCents: number;
      currency: string;
      effectiveFrom: string;
      effectiveTo: string | null;
    }>,
    userId: string,
    onDate: string,
  ): { hourlyRateCents: number; currency: string } | null {
    const applicable = rates
      .filter((r) => {
        if (r.effectiveFrom > onDate) return false;
        if (r.effectiveTo && r.effectiveTo < onDate) return false;
        return true;
      })
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    const userRate = applicable.find((r) => r.userId === userId);
    if (userRate) {
      return {
        hourlyRateCents: userRate.hourlyRateCents,
        currency: userRate.currency,
      };
    }
    const orgRate = applicable.find((r) => r.userId == null);
    return orgRate
      ? {
          hourlyRateCents: orgRate.hourlyRateCents,
          currency: orgRate.currency,
        }
      : null;
  }

  async plannedVsActual(payload: {
    userId: string;
    orgId: string;
    authRole?: string;
    projectId: string;
    from: string;
    to: string;
    filterUserId?: string;
  }) {
    if (!payload.projectId || !payload.from || !payload.to) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'projectId, from, and to are required',
      });
    }
    const estimates = await firstValueFrom(
      this.taskClient
        .send(NATS_PATTERNS.TASK.LIST_ISSUE_ESTIMATES, {
          userId: payload.userId,
          orgId: payload.orgId,
          authRole: payload.authRole,
          projectId: payload.projectId,
          userIdFilter: payload.filterUserId,
        })
        .pipe(
          timeout(15000),
          catchError((err) => {
            this.logger.warn(`list estimates: ${err}`);
            return of({ items: [] });
          }),
        ),
    );
    const slice = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE, {
          orgId: payload.orgId,
          from: payload.from,
          to: payload.to,
          userId: payload.filterUserId,
          projectId: payload.projectId,
          callerService: 'report-svc',
        })
        .pipe(
          timeout(15000),
          catchError(() => of({ entries: [], rates: [] })),
        ),
    );
    const loggedByIssue = new Map<string, number>();
    for (const e of slice.entries ?? []) {
      if (!e.issueId) continue;
      loggedByIssue.set(
        e.issueId,
        (loggedByIssue.get(e.issueId) ?? 0) + (e.seconds ?? 0),
      );
    }
    const items = (estimates.items ?? []).map(
      (i: {
        id: string;
        key: string;
        title: string;
        assigneeId: string | null;
        originalEstSeconds: number;
        timeLoggedSeconds: number;
      }) => {
        const approvedLogged = loggedByIssue.get(i.id) ?? 0;
        const estimated = i.originalEstSeconds ?? 0;
        return {
          issueId: i.id,
          key: i.key,
          title: i.title,
          assigneeId: i.assigneeId,
          estimatedSeconds: estimated,
          loggedSeconds: approvedLogged || i.timeLoggedSeconds || 0,
          approvedLoggedSeconds: approvedLogged,
          varianceSeconds:
            (approvedLogged || i.timeLoggedSeconds || 0) - estimated,
        };
      },
    );
    const rollup = items.reduce(
      (acc: { estimatedSeconds: number; loggedSeconds: number }, row: { estimatedSeconds: number; loggedSeconds: number }) => {
        acc.estimatedSeconds += row.estimatedSeconds;
        acc.loggedSeconds += row.loggedSeconds;
        return acc;
      },
      { estimatedSeconds: 0, loggedSeconds: 0 },
    );
    return {
      projectId: payload.projectId,
      from: payload.from,
      to: payload.to,
      items,
      rollup: {
        ...rollup,
        varianceSeconds: rollup.loggedSeconds - rollup.estimatedSeconds,
      },
    };
  }

  async utilization(payload: {
    userId: string;
    orgId: string;
    authRole?: string;
    from: string;
    to: string;
    filterUserId?: string;
  }) {
    if (!this.canManage(payload.authRole) && payload.filterUserId &&
        payload.filterUserId !== payload.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot view other users utilization',
      });
    }
    if (!payload.from || !payload.to) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'from and to are required',
      });
    }
    const targetUserId =
      this.canManage(payload.authRole)
        ? payload.filterUserId
        : payload.userId;
    const slice = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE, {
          orgId: payload.orgId,
          from: payload.from,
          to: payload.to,
          userId: targetUserId,
          callerService: 'report-svc',
        })
        .pipe(
          timeout(15000),
          catchError(() => of({ entries: [], rates: [] })),
        ),
    );
    const byUser = new Map<
      string,
      { totalSeconds: number; billableSeconds: number }
    >();
    for (const e of slice.entries ?? []) {
      const cur = byUser.get(e.userId) ?? {
        totalSeconds: 0,
        billableSeconds: 0,
      };
      cur.totalSeconds += e.seconds ?? 0;
      if (e.billable) cur.billableSeconds += e.seconds ?? 0;
      byUser.set(e.userId, cur);
    }
    // Capacity: 8h * weekdays in range (leave-aware capacity is on period detail;
    // report uses simple weekday capacity for v1).
    let weekdays = 0;
    const cur = new Date(`${payload.from}T00:00:00Z`);
    const end = new Date(`${payload.to}T00:00:00Z`);
    while (cur <= end) {
      const dow = cur.getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays += 1;
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    const capacitySeconds = weekdays * 8 * 3600;
    const users = [...byUser.entries()].map(([uid, v]) => {
      const rate = this.pickRate(
        slice.rates ?? [],
        uid,
        payload.to,
      );
      const billableHours = v.billableSeconds / 3600;
      const costCents =
        rate != null
          ? Math.round(billableHours * rate.hourlyRateCents)
          : null;
      return {
        userId: uid,
        approvedSeconds: v.totalSeconds,
        billableSeconds: v.billableSeconds,
        capacitySeconds,
        utilizationPct:
          capacitySeconds > 0
            ? Math.round((v.totalSeconds / capacitySeconds) * 1000) / 10
            : null,
        overtimeSeconds: Math.max(0, v.totalSeconds - capacitySeconds),
        costCents,
        currency: rate?.currency ?? null,
        hourlyRateCents: rate?.hourlyRateCents ?? null,
      };
    });
    return { from: payload.from, to: payload.to, users };
  }

  async billableByProject(payload: {
    userId: string;
    orgId: string;
    authRole?: string;
    from: string;
    to: string;
    projectId?: string;
  }) {
    if (!this.canManage(payload.authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Managers only',
      });
    }
    const slice = await firstValueFrom(
      this.timeClient
        .send(NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE, {
          orgId: payload.orgId,
          from: payload.from,
          to: payload.to,
          projectId: payload.projectId,
          callerService: 'report-svc',
        })
        .pipe(
          timeout(15000),
          catchError(() => of({ entries: [], rates: [] })),
        ),
    );
    type Agg = {
      projectId: string | null;
      userId: string;
      billableSeconds: number;
      nonBillableSeconds: number;
    };
    const map = new Map<string, Agg>();
    for (const e of slice.entries ?? []) {
      const key = `${e.projectId ?? 'none'}|${e.userId}`;
      const cur = map.get(key) ?? {
        projectId: e.projectId ?? null,
        userId: e.userId,
        billableSeconds: 0,
        nonBillableSeconds: 0,
      };
      if (e.billable) cur.billableSeconds += e.seconds ?? 0;
      else cur.nonBillableSeconds += e.seconds ?? 0;
      map.set(key, cur);
    }
    const rows = [...map.values()].map((r) => {
      const rate = this.pickRate(slice.rates ?? [], r.userId, payload.to);
      const costCents =
        rate != null
          ? Math.round((r.billableSeconds / 3600) * rate.hourlyRateCents)
          : null;
      return {
        ...r,
        costCents,
        currency: rate?.currency ?? null,
      };
    });
    return { from: payload.from, to: payload.to, rows };
  }
}
