import { Inject, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { firstValueFrom } from 'rxjs';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS } from '@rwptms/shared';
import { RateCard } from '../entities/rate-card.entity';
import { TimesheetAudit } from '../entities/timesheet-audit.entity';
import { TimesheetEntry } from '../entities/timesheet-entry.entity';
import {
  TimesheetPeriod,
  type TimesheetStatus,
} from '../entities/timesheet-period.entity';
import { TimesheetPolicy } from '../entities/timesheet-policy.entity';
import { TaskSession } from '../entities/task-session.entity';
import { Shift } from '../entities/shift.entity';
import { ShiftAssignment } from '../entities/shift-assignment.entity';
import { LeaveRequest } from '../entities/leave-request.entity';
import { TimezoneService } from './timezone.service';

type AuthCtx = {
  userId: string;
  orgId: string;
  authRole?: string;
};

type WorklogRangeRow = {
  id: string;
  issueId: string;
  projectId?: string | null;
  userId: string;
  timeSpent: number;
  loggedDate: string;
  comment?: string | null;
  source?: string;
};

@Injectable()
export class TimesheetService {
  private readonly logger = new Logger(TimesheetService.name);

  constructor(
    @InjectRepository(TimesheetPeriod)
    private readonly periodRepo: Repository<TimesheetPeriod>,
    @InjectRepository(TimesheetEntry)
    private readonly entryRepo: Repository<TimesheetEntry>,
    @InjectRepository(TimesheetAudit)
    private readonly auditRepo: Repository<TimesheetAudit>,
    @InjectRepository(TimesheetPolicy)
    private readonly policyRepo: Repository<TimesheetPolicy>,
    @InjectRepository(RateCard)
    private readonly rateCardRepo: Repository<RateCard>,
    @InjectRepository(TaskSession)
    private readonly taskSessionRepo: Repository<TaskSession>,
    @InjectRepository(Shift)
    private readonly shiftRepo: Repository<Shift>,
    @InjectRepository(ShiftAssignment)
    private readonly shiftAssignmentRepo: Repository<ShiftAssignment>,
    @InjectRepository(LeaveRequest)
    private readonly leaveRepo: Repository<LeaveRequest>,
    private readonly timezoneService: TimezoneService,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private canManage(authRole?: string): boolean {
    return ['manager', 'org_admin', 'super_admin'].includes(
      (authRole ?? '').trim().toLowerCase(),
    );
  }

  private assertManager(authRole?: string): void {
    if (!this.canManage(authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers/admins can perform this action',
      });
    }
  }

  /** Monday (ISO) of the week containing `ymd` in local calendar. */
  weekBoundsForDate(ymd: string): { periodStart: string; periodEnd: string } {
    const [y, m, d] = ymd.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const day = dt.getUTCDay(); // 0 Sun … 6 Sat
    const offsetToMon = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + offsetToMon);
    const start = dt.toISOString().slice(0, 10);
    dt.setUTCDate(dt.getUTCDate() + 6);
    const end = dt.toISOString().slice(0, 10);
    return { periodStart: start, periodEnd: end };
  }

  private localToday(): string {
    return this.timezoneService.todayInTz('UTC');
  }

  private roundSeconds(seconds: number, roundingMinutes: number): number {
    if (!roundingMinutes || roundingMinutes <= 0) return Math.max(0, seconds);
    const step = roundingMinutes * 60;
    return Math.max(0, Math.round(seconds / step) * step);
  }

  async getOrCreatePolicy(orgId: string): Promise<TimesheetPolicy> {
    let policy = await this.policyRepo.findOne({
      where: { organizationId: orgId },
    });
    if (!policy) {
      policy = await this.policyRepo.save(
        this.policyRepo.create({
          organizationId: orgId,
          weekStartsOn: 1,
          dueWeekday: 5,
          reminderHourLocal: 10,
          roundingMinutes: 0,
          requireCommentOnManual: false,
          allowReopen: true,
          overtimeThresholdSeconds: null,
        }),
      );
    }
    return policy;
  }

  private async expectedCapacitySeconds(
    orgId: string,
    userId: string,
    periodStart: string,
    periodEnd: string,
    policy: TimesheetPolicy,
  ): Promise<number> {
    if (policy.overtimeThresholdSeconds != null) {
      return policy.overtimeThresholdSeconds;
    }
    const assignment = await this.shiftAssignmentRepo.findOne({
      where: { organizationId: orgId, userId, isActive: true },
      order: { createdAt: 'DESC' },
    });
    let daySecs = 8 * 3600;
    if (assignment?.shiftId) {
      const shift = await this.shiftRepo.findOne({
        where: { id: assignment.shiftId, organizationId: orgId },
      });
      if (shift?.expectedHours != null) {
        daySecs = Math.max(
          0,
          Math.round(parseFloat(String(shift.expectedHours)) * 3600),
        );
      } else if (shift?.startTime && shift?.endTime) {
        const [sh, sm] = shift.startTime.split(':').map(Number);
        const [eh, em] = shift.endTime.split(':').map(Number);
        daySecs = Math.max(0, eh * 3600 + em * 60 - (sh * 3600 + sm * 60));
      }
    }
    let weekdays = 0;
    const cur = new Date(`${periodStart}T00:00:00Z`);
    const end = new Date(`${periodEnd}T00:00:00Z`);
    while (cur <= end) {
      const dow = cur.getUTCDay();
      if (dow !== 0 && dow !== 6) weekdays += 1;
      cur.setUTCDate(cur.getUTCDate() + 1);
    }
    const leaves = await this.leaveRepo.find({
      where: {
        organizationId: orgId,
        userId,
        status: 'approved',
      },
    });
    let leaveDays = 0;
    for (const leave of leaves) {
      const ls = leave.startDate;
      const le = leave.endDate;
      if (le < periodStart || ls > periodEnd) continue;
      const frac = Math.min(
        1,
        Math.max(0, parseFloat(String(leave.dailyFraction ?? '1')) || 1),
      );
      const from = ls > periodStart ? ls : periodStart;
      const to = le < periodEnd ? le : periodEnd;
      const a = new Date(`${from}T00:00:00Z`);
      const b = new Date(`${to}T00:00:00Z`);
      while (a <= b) {
        const dow = a.getUTCDay();
        if (dow !== 0 && dow !== 6) leaveDays += frac;
        a.setUTCDate(a.getUTCDate() + 1);
      }
    }
    return Math.max(0, Math.round((weekdays - leaveDays) * daySecs));
  }

  private recomputeTotals(entries: TimesheetEntry[]): {
    totalSeconds: number;
    billableSeconds: number;
  } {
    let totalSeconds = 0;
    let billableSeconds = 0;
    for (const e of entries) {
      totalSeconds += e.seconds;
      if (e.billable) billableSeconds += e.seconds;
    }
    return { totalSeconds, billableSeconds };
  }

  private serializePeriod(
    period: TimesheetPeriod,
    entries?: TimesheetEntry[],
  ): Record<string, unknown> {
    return {
      id: period.id,
      organizationId: period.organizationId,
      userId: period.userId,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      status: period.status,
      totalSeconds: period.totalSeconds,
      billableSeconds: period.billableSeconds,
      overtimeSeconds: period.overtimeSeconds,
      submittedAt: period.submittedAt?.toISOString() ?? null,
      reviewedBy: period.reviewedBy,
      reviewedAt: period.reviewedAt?.toISOString() ?? null,
      managerNote: period.managerNote,
      createdAt: period.createdAt.toISOString(),
      updatedAt: period.updatedAt.toISOString(),
      ...(entries
        ? {
            entries: entries.map((e) => ({
              id: e.id,
              periodId: e.periodId,
              organizationId: e.organizationId,
              issueId: e.issueId,
              projectId: e.projectId,
              workDate: e.workDate,
              seconds: e.seconds,
              source: e.source,
              note: e.note,
              billable: e.billable,
              createdAt: e.createdAt.toISOString(),
              updatedAt: e.updatedAt.toISOString(),
            })),
          }
        : {}),
    };
  }

  private async loadPeriodOrThrow(
    periodId: string,
    orgId: string,
  ): Promise<TimesheetPeriod> {
    const period = await this.periodRepo.findOne({
      where: { id: periodId, organizationId: orgId },
    });
    if (!period) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Timesheet period not found',
      });
    }
    return period;
  }

  private assertOwnerOrManager(
    period: TimesheetPeriod,
    ctx: AuthCtx,
  ): void {
    if (period.userId === ctx.userId) return;
    if (this.canManage(ctx.authRole)) return;
    throw new RpcException({
      code: 'NOT_FOUND',
      message: 'Timesheet period not found',
    });
  }

  private assertEditable(period: TimesheetPeriod): void {
    if (period.status === 'draft' || period.status === 'rejected') return;
    throw new RpcException({
      code: 'INVALID_STATE',
      message: `Timesheet is ${period.status} and cannot be edited`,
    });
  }

  private async writeAudit(
    period: TimesheetPeriod,
    actorUserId: string,
    fromStatus: string | null,
    toStatus: string,
    reason?: string | null,
  ): Promise<void> {
    await this.auditRepo.save(
      this.auditRepo.create({
        periodId: period.id,
        organizationId: period.organizationId,
        actorUserId,
        fromStatus,
        toStatus,
        reason: reason ?? null,
      }),
    );
  }

  async getCurrent(ctx: AuthCtx): Promise<Record<string, unknown>> {
    const today = this.localToday();
    const { periodStart, periodEnd } = this.weekBoundsForDate(today);
    let period = await this.periodRepo.findOne({
      where: {
        organizationId: ctx.orgId,
        userId: ctx.userId,
        periodStart,
      },
    });
    if (!period) {
      period = await this.periodRepo.save(
        this.periodRepo.create({
          organizationId: ctx.orgId,
          userId: ctx.userId,
          periodStart,
          periodEnd,
          status: 'draft',
        }),
      );
      await this.rebuildInternal(period, ctx);
      period = await this.loadPeriodOrThrow(period.id, ctx.orgId);
    }
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
      order: { workDate: 'ASC' },
    });
    return this.serializePeriod(period, entries);
  }

  async listMine(
    ctx: AuthCtx,
    opts?: { status?: string; limit?: number },
  ): Promise<{ items: Record<string, unknown>[] }> {
    const qb = this.periodRepo
      .createQueryBuilder('p')
      .where('p.organization_id = :orgId', { orgId: ctx.orgId })
      .andWhere('p.user_id = :userId', { userId: ctx.userId })
      .orderBy('p.period_start', 'DESC')
      .take(Math.min(opts?.limit ?? 26, 52));
    if (opts?.status) {
      qb.andWhere('p.status = :status', { status: opts.status });
    }
    const rows = await qb.getMany();
    return { items: rows.map((p) => this.serializePeriod(p)) };
  }

  async getDetail(
    ctx: AuthCtx,
    periodId: string,
  ): Promise<Record<string, unknown>> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    this.assertOwnerOrManager(period, ctx);
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
      order: { workDate: 'ASC' },
    });
    return this.serializePeriod(period, entries);
  }

  private async fetchWorklogsRange(
    ctx: AuthCtx,
    userId: string,
    from: string,
    to: string,
  ): Promise<WorklogRangeRow[]> {
    try {
      const res = await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.LIST_WORKLOGS_RANGE, {
          userId: ctx.userId,
          orgId: ctx.orgId,
          authRole: ctx.authRole,
          targetUserId: userId,
          from,
          to,
        }),
      );
      if (Array.isArray(res)) return res as WorklogRangeRow[];
      if (res && Array.isArray((res as { items?: unknown }).items)) {
        return (res as { items: WorklogRangeRow[] }).items;
      }
      return [];
    } catch (err) {
      this.logger.warn(
        `LIST_WORKLOGS_RANGE failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      return [];
    }
  }

  private async rebuildInternal(
    period: TimesheetPeriod,
    ctx: AuthCtx,
  ): Promise<TimesheetEntry[]> {
    this.assertEditable(period);
    await this.entryRepo.delete({
      periodId: period.id,
      organizationId: period.organizationId,
    });
    const worklogs = await this.fetchWorklogsRange(
      ctx,
      period.userId,
      period.periodStart,
      period.periodEnd,
    );
    const agg = new Map<
      string,
      {
        issueId: string | null;
        projectId: string | null;
        workDate: string;
        seconds: number;
        source: string;
        note: string | null;
      }
    >();
    for (const wl of worklogs) {
      const workDate = String(wl.loggedDate).slice(0, 10);
      const issueId = wl.issueId ?? null;
      const key = `${workDate}|${issueId ?? 'none'}`;
      const prev = agg.get(key);
      const source =
        wl.source === 'timer' ? 'timer' : wl.source === 'manual' ? 'manual' : 'worklog';
      if (prev) {
        prev.seconds += wl.timeSpent ?? 0;
      } else {
        agg.set(key, {
          issueId,
          projectId: wl.projectId ?? null,
          workDate,
          seconds: wl.timeSpent ?? 0,
          source,
          note: wl.comment ?? null,
        });
      }
    }
    const rows = [...agg.values()].map((v) =>
      this.entryRepo.create({
        periodId: period.id,
        organizationId: period.organizationId,
        issueId: v.issueId,
        projectId: v.projectId,
        workDate: v.workDate,
        seconds: v.seconds,
        source: v.source,
        note: v.note,
        billable: true,
      }),
    );
    const saved = rows.length ? await this.entryRepo.save(rows) : [];
    const totals = this.recomputeTotals(saved);
    const policy = await this.getOrCreatePolicy(period.organizationId);
    const capacity = await this.expectedCapacitySeconds(
      period.organizationId,
      period.userId,
      period.periodStart,
      period.periodEnd,
      policy,
    );
    period.totalSeconds = totals.totalSeconds;
    period.billableSeconds = totals.billableSeconds;
    period.overtimeSeconds = Math.max(0, totals.totalSeconds - capacity);
    await this.periodRepo.save(period);
    return saved;
  }

  async rebuild(
    ctx: AuthCtx,
    periodId: string,
  ): Promise<Record<string, unknown>> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.userId !== ctx.userId && !this.canManage(ctx.authRole)) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Timesheet period not found',
      });
    }
    if (period.userId !== ctx.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the timesheet owner can rebuild',
      });
    }
    const entries = await this.rebuildInternal(period, ctx);
    const fresh = await this.loadPeriodOrThrow(period.id, ctx.orgId);
    return this.serializePeriod(fresh, entries);
  }

  async updateEntry(
    ctx: AuthCtx,
    periodId: string,
    entryId: string,
    patch: {
      seconds?: number;
      note?: string | null;
      billable?: boolean;
      issueId?: string | null;
      projectId?: string | null;
      workDate?: string;
      source?: string;
    },
  ): Promise<Record<string, unknown>> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.userId !== ctx.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the timesheet owner can edit entries',
      });
    }
    this.assertEditable(period);
    const entry = await this.entryRepo.findOne({
      where: {
        id: entryId,
        periodId: period.id,
        organizationId: ctx.orgId,
      },
    });
    if (!entry) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Timesheet entry not found',
      });
    }
    if (patch.seconds != null) {
      if (patch.seconds < 0) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'seconds must be >= 0',
        });
      }
      entry.seconds = Math.floor(patch.seconds);
      if (entry.source === 'worklog' || entry.source === 'timer') {
        entry.source = 'manual';
      }
    }
    if (patch.note !== undefined) entry.note = patch.note;
    if (patch.billable !== undefined) entry.billable = !!patch.billable;
    if (patch.issueId !== undefined) entry.issueId = patch.issueId;
    if (patch.projectId !== undefined) entry.projectId = patch.projectId;
    if (patch.workDate !== undefined) entry.workDate = patch.workDate;
    if (patch.source !== undefined) entry.source = patch.source;
    await this.entryRepo.save(entry);
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
    });
    const totals = this.recomputeTotals(entries);
    const policy = await this.getOrCreatePolicy(ctx.orgId);
    const capacity = await this.expectedCapacitySeconds(
      ctx.orgId,
      period.userId,
      period.periodStart,
      period.periodEnd,
      policy,
    );
    period.totalSeconds = totals.totalSeconds;
    period.billableSeconds = totals.billableSeconds;
    period.overtimeSeconds = Math.max(0, totals.totalSeconds - capacity);
    await this.periodRepo.save(period);
    return this.serializePeriod(period, entries);
  }

  async submit(
    ctx: AuthCtx,
    periodId: string,
  ): Promise<Record<string, unknown>> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.userId !== ctx.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only the timesheet owner can submit',
      });
    }
    if (period.status !== 'draft' && period.status !== 'rejected') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: `Cannot submit timesheet in status ${period.status}`,
      });
    }
    const openTimers = await this.taskSessionRepo.count({
      where: {
        userId: ctx.userId,
        status: In(['active', 'paused']),
      },
    });
    if (openTimers > 0) {
      throw new RpcException({
        code: 'OPEN_TIMERS',
        message: 'Close open task timers before submitting the timesheet',
      });
    }
    const policy = await this.getOrCreatePolicy(ctx.orgId);
    let entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
    });
    if (policy.requireCommentOnManual) {
      const bad = entries.find(
        (e) => e.source === 'manual' && !(e.note && e.note.trim()),
      );
      if (bad) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Manual entries require a comment per org timesheet policy',
        });
      }
    }
    if (policy.roundingMinutes > 0) {
      for (const e of entries) {
        e.seconds = this.roundSeconds(e.seconds, policy.roundingMinutes);
      }
      entries = await this.entryRepo.save(entries);
    }
    const totals = this.recomputeTotals(entries);
    const capacity = await this.expectedCapacitySeconds(
      ctx.orgId,
      period.userId,
      period.periodStart,
      period.periodEnd,
      policy,
    );
    const from = period.status;
    period.status = 'submitted';
    period.totalSeconds = totals.totalSeconds;
    period.billableSeconds = totals.billableSeconds;
    period.overtimeSeconds = Math.max(0, totals.totalSeconds - capacity);
    period.submittedAt = new Date();
    period.reviewedBy = null;
    period.reviewedAt = null;
    period.managerNote = null;
    await this.periodRepo.save(period);
    await this.writeAudit(period, ctx.userId, from, 'submitted');
    this.emit('timesheet.submitted', {
      periodId: period.id,
      userId: period.userId,
      orgId: period.organizationId,
      organizationId: period.organizationId,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
      totalSeconds: period.totalSeconds,
    });
    return this.serializePeriod(period, entries);
  }

  async listPending(
    ctx: AuthCtx,
  ): Promise<{ items: Record<string, unknown>[] }> {
    this.assertManager(ctx.authRole);
    const rows = await this.periodRepo.find({
      where: { organizationId: ctx.orgId, status: 'submitted' },
      order: { submittedAt: 'ASC' },
      take: 100,
    });
    return { items: rows.map((p) => this.serializePeriod(p)) };
  }

  private async freezeWorklogs(period: TimesheetPeriod): Promise<void> {
    try {
      await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.FREEZE_WORKLOG_PERIOD, {
          orgId: period.organizationId,
          userId: period.userId,
          from: period.periodStart,
          to: period.periodEnd,
          periodId: period.id,
          callerService: 'time-svc',
        }),
      );
    } catch (err) {
      this.logger.error(
        `freeze worklogs failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Failed to freeze worklogs for approved timesheet',
      });
    }
  }

  private async unfreezeWorklogs(period: TimesheetPeriod): Promise<void> {
    try {
      await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.UNFREEZE_WORKLOG_PERIOD, {
          orgId: period.organizationId,
          userId: period.userId,
          periodId: period.id,
          callerService: 'time-svc',
        }),
      );
    } catch (err) {
      this.logger.error(
        `unfreeze worklogs failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Failed to unfreeze worklogs for reopened timesheet',
      });
    }
  }

  async approve(
    ctx: AuthCtx,
    periodId: string,
    managerNote?: string | null,
  ): Promise<Record<string, unknown>> {
    this.assertManager(ctx.authRole);
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.status !== 'submitted') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: `Cannot approve timesheet in status ${period.status}`,
      });
    }
    await this.freezeWorklogs(period);
    const from = period.status;
    period.status = 'approved';
    period.reviewedBy = ctx.userId;
    period.reviewedAt = new Date();
    period.managerNote = managerNote?.trim() || null;
    await this.periodRepo.save(period);
    await this.writeAudit(period, ctx.userId, from, 'approved', managerNote);
    this.emit('timesheet.approved', {
      periodId: period.id,
      userId: period.userId,
      orgId: period.organizationId,
      organizationId: period.organizationId,
      reviewedBy: ctx.userId,
      managerNote: period.managerNote,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
    });
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
    });
    return this.serializePeriod(period, entries);
  }

  async reject(
    ctx: AuthCtx,
    periodId: string,
    managerNote?: string | null,
  ): Promise<Record<string, unknown>> {
    this.assertManager(ctx.authRole);
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.status !== 'submitted') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: `Cannot reject timesheet in status ${period.status}`,
      });
    }
    const from = period.status;
    period.status = 'rejected';
    period.reviewedBy = ctx.userId;
    period.reviewedAt = new Date();
    period.managerNote = managerNote?.trim() || null;
    await this.periodRepo.save(period);
    await this.writeAudit(period, ctx.userId, from, 'rejected', managerNote);
    this.emit('timesheet.rejected', {
      periodId: period.id,
      userId: period.userId,
      orgId: period.organizationId,
      organizationId: period.organizationId,
      reviewedBy: ctx.userId,
      managerNote: period.managerNote,
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
    });
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
    });
    return this.serializePeriod(period, entries);
  }

  async reopen(
    ctx: AuthCtx,
    periodId: string,
    reason: string,
  ): Promise<Record<string, unknown>> {
    this.assertManager(ctx.authRole);
    if (!reason?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'reason is required to reopen a timesheet',
      });
    }
    const policy = await this.getOrCreatePolicy(ctx.orgId);
    if (!policy.allowReopen) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Reopening timesheets is disabled by org policy',
      });
    }
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    if (period.status !== 'approved') {
      throw new RpcException({
        code: 'INVALID_STATE',
        message: `Cannot reopen timesheet in status ${period.status}`,
      });
    }
    await this.unfreezeWorklogs(period);
    const from = period.status;
    period.status = 'draft';
    period.submittedAt = null;
    period.reviewedBy = null;
    period.reviewedAt = null;
    period.managerNote = null;
    await this.periodRepo.save(period);
    await this.writeAudit(period, ctx.userId, from, 'draft', reason.trim());
    this.emit('timesheet.reopened', {
      periodId: period.id,
      userId: period.userId,
      orgId: period.organizationId,
      organizationId: period.organizationId,
      reopenedBy: ctx.userId,
      reason: reason.trim(),
      periodStart: period.periodStart,
      periodEnd: period.periodEnd,
    });
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
    });
    return this.serializePeriod(period, entries);
  }

  async listAudit(
    ctx: AuthCtx,
    periodId: string,
  ): Promise<{ items: Record<string, unknown>[] }> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    this.assertOwnerOrManager(period, ctx);
    const rows = await this.auditRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
      order: { createdAt: 'ASC' },
    });
    return {
      items: rows.map((a) => ({
        id: a.id,
        periodId: a.periodId,
        actorUserId: a.actorUserId,
        fromStatus: a.fromStatus,
        toStatus: a.toStatus,
        reason: a.reason,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async exportCsv(ctx: AuthCtx, periodId: string): Promise<{ csv: string }> {
    const period = await this.loadPeriodOrThrow(periodId, ctx.orgId);
    this.assertOwnerOrManager(period, ctx);
    if (
      period.status !== 'approved' &&
      period.userId === ctx.userId &&
      !this.canManage(ctx.authRole)
    ) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only approved timesheets can be exported by the owner',
      });
    }
    const entries = await this.entryRepo.find({
      where: { periodId: period.id, organizationId: ctx.orgId },
      order: { workDate: 'ASC' },
    });
    const header = [
      'userId',
      'periodStart',
      'periodEnd',
      'status',
      'workDate',
      'issueId',
      'projectId',
      'seconds',
      'billable',
      'source',
      'note',
    ];
    const escape = (v: unknown) => {
      const s = v == null ? '' : String(v);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    const lines = [header.join(',')];
    for (const e of entries) {
      lines.push(
        [
          period.userId,
          period.periodStart,
          period.periodEnd,
          period.status,
          e.workDate,
          e.issueId,
          e.projectId,
          e.seconds,
          e.billable,
          e.source,
          e.note,
        ]
          .map(escape)
          .join(','),
      );
    }
    return { csv: lines.join('\n') + '\n' };
  }

  async getPolicy(ctx: AuthCtx): Promise<Record<string, unknown>> {
    const p = await this.getOrCreatePolicy(ctx.orgId);
    return {
      id: p.id,
      organizationId: p.organizationId,
      weekStartsOn: p.weekStartsOn,
      dueWeekday: p.dueWeekday,
      reminderHourLocal: p.reminderHourLocal,
      roundingMinutes: p.roundingMinutes,
      requireCommentOnManual: p.requireCommentOnManual,
      allowReopen: p.allowReopen,
      overtimeThresholdSeconds: p.overtimeThresholdSeconds,
    };
  }

  async updatePolicy(
    ctx: AuthCtx,
    patch: Partial<{
      dueWeekday: number;
      reminderHourLocal: number;
      roundingMinutes: number;
      requireCommentOnManual: boolean;
      allowReopen: boolean;
      overtimeThresholdSeconds: number | null;
    }>,
  ): Promise<Record<string, unknown>> {
    this.assertManager(ctx.authRole);
    const p = await this.getOrCreatePolicy(ctx.orgId);
    if (patch.dueWeekday != null) {
      if (patch.dueWeekday < 1 || patch.dueWeekday > 7) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'dueWeekday must be 1–7 (ISO)',
        });
      }
      p.dueWeekday = patch.dueWeekday;
    }
    if (patch.reminderHourLocal != null) {
      if (patch.reminderHourLocal < 0 || patch.reminderHourLocal > 23) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'reminderHourLocal must be 0–23',
        });
      }
      p.reminderHourLocal = patch.reminderHourLocal;
    }
    if (patch.roundingMinutes != null) {
      if (![0, 1, 5, 15].includes(patch.roundingMinutes)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'roundingMinutes must be 0, 1, 5, or 15',
        });
      }
      p.roundingMinutes = patch.roundingMinutes;
    }
    if (patch.requireCommentOnManual != null) {
      p.requireCommentOnManual = patch.requireCommentOnManual;
    }
    if (patch.allowReopen != null) p.allowReopen = patch.allowReopen;
    if (patch.overtimeThresholdSeconds !== undefined) {
      p.overtimeThresholdSeconds = patch.overtimeThresholdSeconds;
    }
    await this.policyRepo.save(p);
    return this.getPolicy(ctx);
  }

  async listRateCards(ctx: AuthCtx): Promise<{ items: Record<string, unknown>[] }> {
    this.assertManager(ctx.authRole);
    const rows = await this.rateCardRepo.find({
      where: { organizationId: ctx.orgId },
      order: { effectiveFrom: 'DESC' },
    });
    return {
      items: rows.map((r) => ({
        id: r.id,
        organizationId: r.organizationId,
        userId: r.userId,
        currency: r.currency,
        hourlyRateCents: r.hourlyRateCents,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      })),
    };
  }

  async upsertRateCard(
    ctx: AuthCtx,
    body: {
      id?: string;
      userId?: string | null;
      currency?: string;
      hourlyRateCents: number;
      effectiveFrom: string;
      effectiveTo?: string | null;
    },
  ): Promise<Record<string, unknown>> {
    this.assertManager(ctx.authRole);
    if (body.hourlyRateCents == null || body.hourlyRateCents < 0) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'hourlyRateCents must be >= 0',
      });
    }
    let row: RateCard | null = null;
    if (body.id) {
      row = await this.rateCardRepo.findOne({
        where: { id: body.id, organizationId: ctx.orgId },
      });
      if (!row) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Rate card not found',
        });
      }
    } else {
      row = this.rateCardRepo.create({ organizationId: ctx.orgId });
    }
    row.userId = body.userId === undefined ? row.userId ?? null : body.userId;
    row.currency = (body.currency ?? row.currency ?? 'USD').toUpperCase().slice(0, 3);
    row.hourlyRateCents = Math.floor(body.hourlyRateCents);
    row.effectiveFrom = body.effectiveFrom;
    row.effectiveTo =
      body.effectiveTo === undefined ? row.effectiveTo ?? null : body.effectiveTo;
    const saved = await this.rateCardRepo.save(row);
    return {
      id: saved.id,
      organizationId: saved.organizationId,
      userId: saved.userId,
      currency: saved.currency,
      hourlyRateCents: saved.hourlyRateCents,
      effectiveFrom: saved.effectiveFrom,
      effectiveTo: saved.effectiveTo,
    };
  }

  async deleteRateCard(ctx: AuthCtx, id: string): Promise<{ success: true }> {
    this.assertManager(ctx.authRole);
    const row = await this.rateCardRepo.findOne({
      where: { id, organizationId: ctx.orgId },
    });
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Rate card not found',
      });
    }
    await this.rateCardRepo.remove(row);
    return { success: true };
  }

  /** Internal for report-svc: approved entries + rates in range. */
  async reportApprovedSlice(payload: {
    orgId: string;
    from: string;
    to: string;
    userId?: string;
    projectId?: string;
    callerService?: string;
  }): Promise<{
    entries: Array<{
      userId: string;
      projectId: string | null;
      issueId: string | null;
      workDate: string;
      seconds: number;
      billable: boolean;
      periodId: string;
    }>;
    rates: Array<{
      userId: string | null;
      hourlyRateCents: number;
      currency: string;
      effectiveFrom: string;
      effectiveTo: string | null;
    }>;
  }> {
    if (payload.callerService !== 'report-svc') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Internal only',
      });
    }
    const qb = this.entryRepo
      .createQueryBuilder('e')
      .innerJoin(TimesheetPeriod, 'p', 'p.id = e.period_id')
      .where('e.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('p.status = :st', { st: 'approved' })
      .andWhere('e.work_date >= :from', { from: payload.from })
      .andWhere('e.work_date <= :to', { to: payload.to });
    if (payload.userId) {
      qb.andWhere('p.user_id = :uid', { uid: payload.userId });
    }
    if (payload.projectId) {
      qb.andWhere('e.project_id = :pid', { pid: payload.projectId });
    }
    const entries = await qb
      .select([
        'e.issue_id AS "issueId"',
        'e.project_id AS "projectId"',
        'e.work_date AS "workDate"',
        'e.seconds AS seconds',
        'e.billable AS billable',
        'e.period_id AS "periodId"',
        'p.user_id AS "userId"',
      ])
      .getRawMany();
    const rates = await this.rateCardRepo.find({
      where: { organizationId: payload.orgId },
    });
    return {
      entries: entries.map((r) => ({
        userId: r.userId,
        projectId: r.projectId,
        issueId: r.issueId,
        workDate: r.workDate,
        seconds: Number(r.seconds) || 0,
        billable: !!r.billable,
        periodId: r.periodId,
      })),
      rates: rates.map((r) => ({
        userId: r.userId,
        hourlyRateCents: r.hourlyRateCents,
        currency: r.currency,
        effectiveFrom: r.effectiveFrom,
        effectiveTo: r.effectiveTo,
      })),
    };
  }

  /** Daily reminder: draft periods when today ISO weekday matches dueWeekday. */
  @Cron('15 * * * *')
  async reminderCron(): Promise<void> {
    const policies = await this.policyRepo.find();
    for (const policy of policies) {
      try {
        await this.runRemindersForOrg(policy);
      } catch (err) {
        this.logger.warn(
          `timesheet reminder org=${policy.organizationId}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  private async runRemindersForOrg(policy: TimesheetPolicy): Promise<void> {
    // Use UTC date for cron idempotency; hour gate uses UTC hour vs reminderHourLocal (approx).
    const now = new Date();
    if (now.getUTCHours() !== policy.reminderHourLocal) return;
    const todayYmd = now.toISOString().slice(0, 10);
    if (policy.lastReminderDate === todayYmd) return;
    const isoDow = ((now.getUTCDay() + 6) % 7) + 1; // Mon=1 … Sun=7
    if (isoDow !== policy.dueWeekday) return;

    const drafts = await this.periodRepo.find({
      where: {
        organizationId: policy.organizationId,
        status: In(['draft', 'rejected'] as TimesheetStatus[]),
      },
      take: 500,
    });
    const { periodStart } = this.weekBoundsForDate(todayYmd);
    for (const period of drafts) {
      if (period.periodStart !== periodStart) continue;
      this.emit('timesheet.reminder', {
        periodId: period.id,
        userId: period.userId,
        orgId: period.organizationId,
        organizationId: period.organizationId,
        dueWeekday: policy.dueWeekday,
        periodStart: period.periodStart,
        periodEnd: period.periodEnd,
      });
    }
    policy.lastReminderDate = todayYmd;
    await this.policyRepo.save(policy);
  }
}
