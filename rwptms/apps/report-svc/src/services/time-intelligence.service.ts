import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom, timeout, throwError } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import {
  ProductivityPrivacySetting,
  type ProductivityPrivacyMode,
} from '../entities/productivity-privacy-setting.entity';

const RPC_TIMEOUT_MS = 15000;
const MAX_RANGE_DAYS = 366;

type MemberDisplay = { displayName: string; email: string | null };
type ProjectDisplay = { id: string; name: string; status: string };

@Injectable()
export class TimeIntelligenceService {
  private readonly logger = new Logger(TimeIntelligenceService.name);

  constructor(
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @InjectRepository(ProductivityPrivacySetting)
    private readonly privacyRepo: Repository<ProductivityPrivacySetting>,
  ) {}

  private canManage(authRole?: string): boolean {
    return ['manager', 'org_admin', 'super_admin'].includes(
      (authRole ?? '').trim().toLowerCase(),
    );
  }

  private validateDateRange(from: string, to: string): void {
    if (!from?.trim() || !to?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'from and to are required (YYYY-MM-DD)',
      });
    }
  }

  private assertDateRange(from: string, to: string): void {
    this.validateDateRange(from, to);
    const fromD = new Date(`${from}T00:00:00Z`);
    const toD = new Date(`${to}T00:00:00Z`);
    if (Number.isNaN(fromD.getTime()) || Number.isNaN(toD.getTime())) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'from and to must be valid dates (YYYY-MM-DD)',
      });
    }
    if (fromD > toD) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'from must be on or before to',
      });
    }
    const days =
      Math.floor((toD.getTime() - fromD.getTime()) / (24 * 3600 * 1000)) + 1;
    if (days > MAX_RANGE_DAYS) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Date range cannot exceed ${MAX_RANGE_DAYS} days`,
      });
    }
  }

  private natsUnavailable(context: string, err: unknown): never {
    this.logger.warn(`${context}: ${String(err)}`);
    throw new RpcException({
      code: 'SERVICE_UNAVAILABLE',
      message: 'A required service is temporarily unavailable',
    });
  }

  private async sendRpc<T>(
    client: ClientProxy,
    pattern: string,
    payload: unknown,
    context: string,
  ): Promise<T> {
    return firstValueFrom(
      client.send<T>(pattern, payload).pipe(
        timeout(RPC_TIMEOUT_MS),
        catchError((err) => {
          this.natsUnavailable(context, err);
          return throwError(() => err);
        }),
      ),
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

  private async resolveMemberDisplay(
    userId: string,
    orgId: string,
    memberIds: string[],
  ): Promise<Record<string, MemberDisplay>> {
    const ids = [...new Set(memberIds.filter(Boolean))];
    if (ids.length === 0) return {};
    return this.sendRpc<Record<string, MemberDisplay>>(
      this.userClient,
      NATS_PATTERNS.USER.RESOLVE_MEMBER_DISPLAY,
      { userId, orgId, memberIds: ids },
      'resolveMemberDisplay',
    );
  }

  private async resolveProjectNames(
    userId: string,
    orgId: string,
    projectIds: string[],
  ): Promise<Record<string, ProjectDisplay>> {
    const ids = [...new Set(projectIds.filter((id) => id != null && id !== ''))];
    if (ids.length === 0) return {};
    return this.sendRpc<Record<string, ProjectDisplay>>(
      this.projectClient,
      NATS_PATTERNS.PROJECT.RESOLVE_NAMES,
      { userId, orgId, projectIds: ids },
      'resolveProjectNames',
    );
  }

  private billableMoneyFields(
    billableSeconds: number,
    rate: { hourlyRateCents: number; currency: string } | null,
  ): {
    costCents: number | null;
    amountCents: number | null;
    hourlyRateCents: number | null;
    currency: string | null;
    rateMissing: boolean;
  } {
    if (rate == null) {
      return {
        costCents: null,
        amountCents: null,
        hourlyRateCents: null,
        currency: null,
        rateMissing: true,
      };
    }
    const costCents = Math.round(
      (billableSeconds / 3600) * rate.hourlyRateCents,
    );
    return {
      costCents,
      amountCents: costCents,
      hourlyRateCents: rate.hourlyRateCents,
      currency: rate.currency,
      rateMissing: false,
    };
  }

  async plannedVsActual(payload: {
    userId: string;
    orgId: string;
    authRole?: string;
    projectId?: string;
    from: string;
    to: string;
    filterUserId?: string;
  }) {
    this.assertDateRange(payload.from, payload.to);

    const estimates = await this.sendRpc<{ items: unknown[] }>(
      this.taskClient,
      NATS_PATTERNS.TASK.LIST_ISSUE_ESTIMATES,
      {
        userId: payload.userId,
        orgId: payload.orgId,
        authRole: payload.authRole,
        projectId: payload.projectId,
        userIdFilter: payload.filterUserId,
      },
      'listIssueEstimates',
    );

    const slice = await this.sendRpc<{
      entries: Array<{ issueId?: string; seconds?: number }>;
    }>(
      this.timeClient,
      NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE,
      {
        orgId: payload.orgId,
        from: payload.from,
        to: payload.to,
        userId: payload.filterUserId,
        projectId: payload.projectId,
        callerService: 'report-svc',
      },
      'timesheetApprovedSlice',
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
          estimateSeconds: estimated,
          loggedSeconds: approvedLogged || i.timeLoggedSeconds || 0,
          approvedLoggedSeconds: approvedLogged,
          varianceSeconds:
            (approvedLogged || i.timeLoggedSeconds || 0) - estimated,
        };
      },
    );
    const rollup = items.reduce(
      (
        acc: { estimatedSeconds: number; loggedSeconds: number },
        row: { estimatedSeconds: number; loggedSeconds: number },
      ) => {
        acc.estimatedSeconds += row.estimatedSeconds;
        acc.loggedSeconds += row.loggedSeconds;
        return acc;
      },
      { estimatedSeconds: 0, loggedSeconds: 0 },
    );
    return {
      projectId: payload.projectId ?? null,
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
    this.assertDateRange(payload.from, payload.to);

    const targetUserId =
      this.canManage(payload.authRole)
        ? payload.filterUserId
        : payload.userId;
    const slice = await this.sendRpc<{
      entries: Array<{
        userId: string;
        seconds?: number;
        billable?: boolean;
      }>;
      rates: Array<{
        userId: string | null;
        hourlyRateCents: number;
        currency: string;
        effectiveFrom: string;
        effectiveTo: string | null;
      }>;
    }>(
      this.timeClient,
      NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE,
      {
        orgId: payload.orgId,
        from: payload.from,
        to: payload.to,
        userId: targetUserId,
        callerService: 'report-svc',
      },
      'timesheetApprovedSlice',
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
    let weekdays = 0;
    const cur = new Date(`${payload.from}T00:00:00Z`);
    const end = new Date(`${payload.to}T00:00:00Z`);
    while (cur <= end) {
      const dow = cur.getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays += 1;
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    const capacitySeconds = weekdays * 8 * 3600;

    const userIds = [...byUser.keys()];
    const displayMap = await this.resolveMemberDisplay(
      payload.userId,
      payload.orgId,
      userIds,
    );

    const users = [...byUser.entries()].map(([uid, v]) => {
      const rate = this.pickRate(slice.rates ?? [], uid, payload.to);
      const money = this.billableMoneyFields(v.billableSeconds, rate);
      const display = displayMap[uid];
      return {
        userId: uid,
        displayName: display?.displayName ?? null,
        userName: display?.displayName ?? null,
        userMissing: !display,
        approvedSeconds: v.totalSeconds,
        billableSeconds: v.billableSeconds,
        capacitySeconds,
        utilizationPct:
          capacitySeconds > 0
            ? Math.round((v.totalSeconds / capacitySeconds) * 1000) / 10
            : null,
        overtimeSeconds: Math.max(0, v.totalSeconds - capacitySeconds),
        ...money,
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
    this.assertDateRange(payload.from, payload.to);

    const slice = await this.sendRpc<{
      entries: Array<{
        projectId?: string;
        userId: string;
        seconds?: number;
        billable?: boolean;
      }>;
      rates: Array<{
        userId: string | null;
        hourlyRateCents: number;
        currency: string;
        effectiveFrom: string;
        effectiveTo: string | null;
      }>;
    }>(
      this.timeClient,
      NATS_PATTERNS.TIME.TIMESHEET_APPROVED_SLICE,
      {
        orgId: payload.orgId,
        from: payload.from,
        to: payload.to,
        projectId: payload.projectId,
        callerService: 'report-svc',
      },
      'timesheetApprovedSlice',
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

    const rowValues = [...map.values()];
    const [displayMap, projectMap] = await Promise.all([
      this.resolveMemberDisplay(
        payload.userId,
        payload.orgId,
        rowValues.map((r) => r.userId),
      ),
      this.resolveProjectNames(
        payload.userId,
        payload.orgId,
        rowValues.map((r) => r.projectId).filter(Boolean) as string[],
      ),
    ]);

    const rows = rowValues.map((r) => {
      const rate = this.pickRate(slice.rates ?? [], r.userId, payload.to);
      const money = this.billableMoneyFields(r.billableSeconds, rate);
      const userDisplay = displayMap[r.userId];
      const proj = r.projectId ? projectMap[r.projectId] : undefined;
      return {
        ...r,
        ...money,
        displayName: userDisplay?.displayName ?? null,
        userName: userDisplay?.displayName ?? null,
        userMissing: !userDisplay,
        projectName: proj?.name ?? null,
        projectMissing: r.projectId != null && !proj,
      };
    });

    const byProject = new Map<
      string,
      {
        projectId: string;
        projectName: string | null;
        billableSeconds: number;
        nonBillableSeconds: number;
        amountCents: number;
        rateMissing: boolean;
      }
    >();
    for (const r of rows) {
      if (!r.projectId) continue;
      const cur = byProject.get(r.projectId) ?? {
        projectId: r.projectId,
        projectName: r.projectName,
        billableSeconds: 0,
        nonBillableSeconds: 0,
        amountCents: 0,
        rateMissing: false,
      };
      cur.billableSeconds += r.billableSeconds;
      cur.nonBillableSeconds += r.nonBillableSeconds;
      if (r.amountCents != null) cur.amountCents += r.amountCents;
      cur.rateMissing = cur.rateMissing || r.rateMissing;
      if (!cur.projectName && r.projectName) cur.projectName = r.projectName;
      byProject.set(r.projectId, cur);
    }

    return {
      from: payload.from,
      to: payload.to,
      rows,
      byProject: [...byProject.values()],
    };
  }
}