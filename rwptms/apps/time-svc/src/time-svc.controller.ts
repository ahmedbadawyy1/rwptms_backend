import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { EventPattern } from '@nestjs/microservices';
import { Cron } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, IsNull, In, Brackets } from 'typeorm';
import { DataSource } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { DateTime } from 'luxon';
import {
  AttendanceDispute,
  AttendanceDisputeAudit,
  HolidayCalendar,
  LeaveRequest,
  LocationPolicy,
  SessionReconciliationLog,
  Shift,
  ShiftAssignment,
  TaskSession,
  WorkModePolicy,
  WorkSession,
  WorkSessionBreak,
} from './entities';
import type { BreakType } from './entities/work-session-break.entity';
import type { SessionStatus } from './entities/task-session.entity';
import { TimezoneService } from './services/timezone.service';
import { SessionMetricsService } from './services/session-metrics.service';
import { WorkforcePolicyService } from './services/workforce-policy.service';

type CheckinPayload = {
  userId: string;
  orgId: string;
  timezone?: string;
  ipAddress?: string;
  agentVersion?: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  deviceInfo?: string;
  force?: boolean;
  overrideReason?: string;
  authRole?: string;
};

type CheckoutPayload = {
  userId: string;
  orgId: string;
  timezone?: string;
  lat?: number;
  lng?: number;
  accuracyM?: number;
  deviceInfo?: string;
  force?: boolean;
  overrideReason?: string;
  authRole?: string;
  checkoutAt?: string;
  autoCheckout?: boolean;
};

type BreakStartPayload = {
  userId: string;
  orgId: string;
  breakType?: BreakType;
};

type BreakEndPayload = { userId: string; orgId: string };

type TaskTimerPayload = {
  userId: string;
  orgId: string;
  taskId: string;
  notes?: string | null;
};

type ValidatePayload = { userId: string; orgId: string };

type CorrectPayload = {
  userId: string;
  orgId: string;
  workSessionId: string;
  role?: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  reason?: string;
};

type GetTimelinePayload = {
  userId: string;
  orgId: string;
  workSessionId?: string;
  date?: string;
  timezone?: string;
};

type ListByOrgPayload = {
  userId: string;
  orgId: string;
  authRole?: string;
  userIdFilter?: string;
  teamId?: string;
  date?: string;
};

type DisputePayload = ListByOrgPayload & {
  id?: string;
  status?: string;
  category?: string;
  reason?: string;
  managerNote?: string;
  workSessionId?: string;
};

@Controller()
export class TimeSvcController {
  private readonly logger = new Logger(TimeSvcController.name);
  private readonly orgTimezoneCache = new Map<
    string,
    { timezone: string; fetchedAt: number }
  >();
  private readonly orgTimezoneCacheTtlMs = 15 * 60 * 1000;
  private readonly orgAutoCheckoutSchedule = new Map<
    string,
    { timezone: string; nextAutoCheckoutAtMs: number }
  >();
  private readonly autoCheckoutLockKey = 915_001;
  private readonly orgAgentPolicyCache = new Map<
    string,
    {
      requireAgentForCheckin: boolean;
      autoCheckoutOnAgentStop: boolean;
      fetchedAt: number;
    }
  >();
  private readonly orgAgentPolicyCacheTtlMs = 30_000;

  constructor(
    @InjectRepository(WorkSession)
    private readonly sessionRepo: Repository<WorkSession>,
    @InjectRepository(WorkSessionBreak)
    private readonly breakRepo: Repository<WorkSessionBreak>,
    @InjectRepository(TaskSession)
    private readonly taskSessionRepo: Repository<TaskSession>,
    @InjectRepository(Shift)
    private readonly shiftRepo: Repository<Shift>,
    @InjectRepository(ShiftAssignment)
    private readonly shiftAssignmentRepo: Repository<ShiftAssignment>,
    @InjectRepository(LocationPolicy)
    private readonly locationPolicyRepo: Repository<LocationPolicy>,
    @InjectRepository(LeaveRequest)
    private readonly leaveRepo: Repository<LeaveRequest>,
    @InjectRepository(HolidayCalendar)
    private readonly holidayRepo: Repository<HolidayCalendar>,
    @InjectRepository(WorkModePolicy)
    private readonly workModePolicyRepo: Repository<WorkModePolicy>,
    @InjectRepository(AttendanceDispute)
    private readonly attendanceDisputeRepo: Repository<AttendanceDispute>,
    @InjectRepository(AttendanceDisputeAudit)
    private readonly attendanceDisputeAuditRepo: Repository<AttendanceDisputeAudit>,
    @InjectRepository(SessionReconciliationLog)
    private readonly reconciliationRepo: Repository<SessionReconciliationLog>,
    private readonly dataSource: DataSource,
    private readonly timezoneService: TimezoneService,
    private readonly sessionMetrics: SessionMetricsService,
    private readonly workforcePolicy: WorkforcePolicyService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private async getOrgAgentPolicy(
    orgId: string,
    userId?: string,
  ): Promise<{
    requireAgentForCheckin: boolean;
    autoCheckoutOnAgentStop: boolean;
  }> {
    const cached = this.orgAgentPolicyCache.get(orgId);
    if (cached && Date.now() - cached.fetchedAt < this.orgAgentPolicyCacheTtlMs) {
      return {
        requireAgentForCheckin: cached.requireAgentForCheckin,
        autoCheckoutOnAgentStop: cached.autoCheckoutOnAgentStop,
      };
    }
    type OrgAgentFlags = {
      requireAgentForCheckin?: boolean;
      autoCheckoutOnAgentStop?: boolean;
    };
    let org: OrgAgentFlags | null = null;
    try {
      const raw = await firstValueFrom(
        (userId
          ? this.userClient.send(NATS_PATTERNS.USER.GET_ORG, { userId, orgId })
          : this.userClient.send(NATS_PATTERNS.USER.GET_ORG_BY_ID, {
              orgId,
              callerService: 'time-svc',
            })
        ).pipe(
          timeout(5000),
          catchError(() => of(null)),
        ),
      );
      org = (raw ?? null) as OrgAgentFlags | null;
    } catch {
      org = null;
    }
    const policy = {
      requireAgentForCheckin: Boolean(org?.requireAgentForCheckin),
      autoCheckoutOnAgentStop: Boolean(org?.autoCheckoutOnAgentStop),
    };
    this.orgAgentPolicyCache.set(orgId, { ...policy, fetchedAt: Date.now() });
    return policy;
  }

  private async isAgentOnline(userId: string, orgId: string): Promise<boolean> {
    try {
      const res = (await firstValueFrom(
        this.agentClient
          .send(NATS_PATTERNS.AGENT.IS_ONLINE, { userId, orgId })
          .pipe(
            timeout(5000),
            catchError(() => of({ online: false })),
          ),
      )) as { online?: boolean } | null;
      return Boolean(res?.online);
    } catch {
      return false;
    }
  }

  private async syncTimerWorklog(input: {
    userId: string;
    orgId: string;
    taskId: string;
    durationSecs: number;
    endedAt: Date;
  }): Promise<void> {
    if (!input.taskId?.trim() || input.durationSecs <= 0) return;
    try {
      await firstValueFrom(
        this.taskClient.send(NATS_PATTERNS.TASK.ADD_WORKLOG, {
          userId: input.userId,
          orgId: input.orgId,
          taskId: input.taskId,
          timeSpent: input.durationSecs,
          source: 'timer',
          loggedDate: input.endedAt.toISOString().slice(0, 10),
          comment: null,
        }),
      );
    } catch (err) {
      this.logger.warn(
        `TASK.ADD_WORKLOG(timer) failed for task ${input.taskId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  /**
   * Overlay active/idle from activity_logs when present so managers see real
   * totals for open sessions and sessions where checkout saved zeros before batches landed.
   */
  private async enrichSessionsWithActivityMetrics(
    sessions: WorkSession[],
  ): Promise<void> {
    const ids = sessions.map((s) => s.id);
    if (ids.length === 0) return;
    try {
      const res = (await firstValueFrom(
        this.agentClient
          .send(NATS_PATTERNS.AGENT.GET_SESSION_METRICS_BULK, {
            workSessionIds: ids,
          })
          .pipe(
            timeout(15_000),
            catchError(() =>
              of({
                metrics: {} as Record<
                  string,
                  { activeSecs: number; idleSecs: number }
                >,
              }),
            ),
          ),
      )) as {
        metrics?: Record<string, { activeSecs: number; idleSecs: number }>;
      };
      const liveMap = res?.metrics ?? {};
      for (const s of sessions) {
        const live = liveMap[s.id];
        if (!live) continue;
        const liveTotal = (live.activeSecs ?? 0) + (live.idleSecs ?? 0);
        if (liveTotal > 0) {
          s.activeSecs = live.activeSecs;
          s.idleSecs = live.idleSecs;
          const den = live.activeSecs + live.idleSecs;
          s.productivityPct =
            den > 0
              ? String(Math.round((live.activeSecs / den) * 10000) / 100)
              : null;
        } else {
          s.productivityPct = null;
        }
      }
      for (const s of sessions) {
        const act = s.activeSecs ?? 0;
        const idl = s.idleSecs ?? 0;
        if (act + idl <= 0) {
          s.productivityPct = null;
        }
      }
    } catch {
      /* keep stored snapshot */
    }
  }

  private canOverridePolicy(authRole?: string): boolean {
    return ['manager', 'org_admin', 'super_admin'].includes(
      (authRole ?? '').trim().toLowerCase(),
    );
  }

  private sessionDurationSecs(session: WorkSession, until = new Date()): number {
    const startedAt = new Date(session.checkedInAt).getTime();
    const endedAt = new Date(session.checkedOutAt ?? until).getTime();
    return Math.max(0, Math.floor((endedAt - startedAt) / 1000));
  }

  private overlapSecs(
    startA: Date,
    endA: Date,
    startB: Date,
    endB: Date,
  ): number {
    const start = Math.max(startA.getTime(), startB.getTime());
    const end = Math.min(endA.getTime(), endB.getTime());
    return Math.max(0, Math.floor((end - start) / 1000));
  }

  private ratioPortion(value: number | null | undefined, numerator: number, denominator: number): number {
    if (!value || denominator <= 0 || numerator <= 0) return 0;
    return Math.round((value * numerator) / denominator);
  }

  private toDateTime(date: Date, timezone: string): DateTime {
    return DateTime.fromJSDate(date).setZone(timezone);
  }

  private buildSessionDayEnd(sessionDate: string, timezone: string): Date {
    return DateTime.fromISO(`${sessionDate}T23:59:59.999`, {
      zone: timezone || 'UTC',
    }).toJSDate();
  }

  private enforceSameDayCheckout(
    session: WorkSession,
    proposedCheckoutAt: Date,
    timezone: string,
  ): Date {
    const checkinDate = DateTime.fromJSDate(new Date(session.checkedInAt), {
      zone: timezone || 'UTC',
    }).toISODate();
    const checkoutDate = DateTime.fromJSDate(proposedCheckoutAt, {
      zone: timezone || 'UTC',
    }).toISODate();
    if (checkoutDate === checkinDate) return proposedCheckoutAt;
    const sessionDay =
      session.date ??
      checkinDate ??
      DateTime.fromJSDate(new Date(session.checkedInAt), { zone: 'utc' }).toISODate() ??
      new Date(session.checkedInAt).toISOString().slice(0, 10);
    const dayEnd = this.buildSessionDayEnd(sessionDay, timezone);
    return new Date(Math.max(dayEnd.getTime(), new Date(session.checkedInAt).getTime()));
  }

  private async getOrgTimezoneMap(orgIds: string[]): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (orgIds.length === 0) return result;
    const nowMs = Date.now();
    const uniqueOrgIds = Array.from(new Set(orgIds));
    const missing = new Set<string>();

    for (const orgId of uniqueOrgIds) {
      const cached = this.orgTimezoneCache.get(orgId);
      if (cached && nowMs - cached.fetchedAt < this.orgTimezoneCacheTtlMs) {
        result.set(orgId, cached.timezone);
      } else {
        missing.add(orgId);
      }
    }
    if (missing.size === 0) return result;

    let page = 1;
    const limit = 500;
    while (true) {
      const res = (await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_ORGS, { page, limit })
          .pipe(
            timeout(10_000),
            catchError(() => of({ data: [] as Array<{ id: string; timezone?: string }> })),
          ),
      )) as { data?: Array<{ id: string; timezone?: string }> };

      const rows = res?.data ?? [];
      for (const org of rows) {
        if (missing.has(org.id)) {
          const timezone = org.timezone?.trim() || 'UTC';
          result.set(org.id, timezone);
          this.orgTimezoneCache.set(org.id, { timezone, fetchedAt: nowMs });
          missing.delete(org.id);
        }
      }
      if (missing.size === 0) break;
      if (rows.length < limit) break;
      page += 1;
    }
    for (const orgId of missing) {
      result.set(orgId, 'UTC');
      this.orgTimezoneCache.set(orgId, { timezone: 'UTC', fetchedAt: nowMs });
    }
    return result;
  }

  private computeNextOrgAutoCheckoutAtMs(
    timezone: string,
    fromDate: Date = new Date(),
  ): number {
    return DateTime.fromJSDate(fromDate)
      .setZone(timezone || 'UTC')
      .plus({ days: 1 })
      .startOf('day')
      .toUTC()
      .toMillis();
  }

  private async listOrgsWithOpenSessions(): Promise<string[]> {
    const rows = (await this.sessionRepo
      .createQueryBuilder('s')
      .select('DISTINCT s.organizationId', 'organizationId')
      .where('s.status IN (:...statuses)', { statuses: ['active', 'on_break'] })
      .andWhere('s.checkedOutAt IS NULL')
      .getRawMany()) as Array<{ organizationId: string | null }>;
    return rows
      .map((row) => row.organizationId?.trim())
      .filter((id): id is string => Boolean(id));
  }

  private async finalizeSessionCheckout(
    session: WorkSession,
    checkedOutAt: Date,
    options?: { autoCheckout?: boolean; actorUserId?: string; orgId?: string },
  ): Promise<WorkSession | null> {
    const guard = await this.sessionRepo.update(
      {
        id: session.id,
        checkedOutAt: IsNull(),
        status: In(['active', 'on_break']),
      },
      {
        checkedOutAt,
        status: 'completed',
        autoCheckout: options?.autoCheckout ?? false,
      },
    );
    if (!guard.affected) {
      return this.sessionRepo.findOne({ where: { id: session.id } });
    }

    const totalSecs = Math.floor(
      (checkedOutAt.getTime() - new Date(session.checkedInAt).getTime()) / 1000,
    );

    let activeSecs = 0;
    let idleSecs = 0;
    try {
      const metrics = await firstValueFrom(
        this.agentClient
          .send(NATS_PATTERNS.AGENT.GET_SESSION_METRICS, {
            workSessionId: session.id,
          })
          .pipe(
            timeout(5000),
            catchError(() => of({ activeSecs: 0, idleSecs: 0 })),
          ),
      );
      activeSecs = metrics?.activeSecs ?? 0;
      idleSecs = metrics?.idleSecs ?? 0;
    } catch {
      activeSecs = 0;
      idleSecs = 0;
    }

    const denominator = activeSecs + idleSecs;
    const productivityPct =
      denominator > 0
        ? this.sessionMetrics.computeProductivityPct(activeSecs, idleSecs)
        : null;

    const shift =
      session.shiftId != null
        ? await this.shiftRepo.findOne({
            where: { id: session.shiftId, organizationId: session.organizationId },
          })
        : null;
    const timezone = session.shiftTimezone?.trim() || 'UTC';
    const shiftWindow = shift
      ? this.workforcePolicy.buildShiftWindow(session.date, shift, timezone)
      : null;
    const effectiveStartTime =
      session.effectiveStartTime ??
      (shiftWindow
        ? new Date(
            Math.max(
              new Date(session.checkedInAt).getTime(),
              shiftWindow.startUtc.getTime(),
            ),
          )
        : new Date(session.checkedInAt));
    const effectiveEndTime = shiftWindow
      ? new Date(
          Math.min(checkedOutAt.getTime(), shiftWindow.endUtc.getTime()),
        )
      : checkedOutAt;
    const effectiveWorkSecs = Math.max(
      0,
      Math.floor(
        (effectiveEndTime.getTime() - effectiveStartTime.getTime()) / 1000,
      ),
    );
    const effectiveActiveSecs = this.ratioPortion(
      activeSecs,
      effectiveWorkSecs,
      totalSecs || 1,
    );
    const effectiveIdleSecs = this.ratioPortion(
      idleSecs,
      effectiveWorkSecs,
      totalSecs || 1,
    );
    const overtimeSeconds =
      shiftWindow == null
        ? 0
        : Math.max(
            0,
            Math.floor(
              (checkedOutAt.getTime() - shiftWindow.endUtc.getTime()) / 1000,
            ),
          );
    const idleOvertimeSeconds = this.ratioPortion(
      idleSecs,
      overtimeSeconds,
      totalSecs || 1,
    );
    const netOvertimeSeconds = Math.max(
      0,
      overtimeSeconds - idleOvertimeSeconds,
    );
    const leftEarly = Boolean(
      shiftWindow && checkedOutAt.getTime() < shiftWindow.endUtc.getTime(),
    );

    await this.sessionRepo.update(session.id, {
      totalSecs,
      activeSecs,
      idleSecs,
      effectiveStartTime,
      effectiveEndTime,
      effectiveWorkSecs,
      effectiveActiveSecs,
      effectiveIdleSecs,
      overtimeSeconds,
      idleOvertimeSeconds,
      netOvertimeSeconds,
      leftEarly,
      productivityPct: productivityPct != null ? String(productivityPct) : null,
    });

    const openTaskSessions = await this.taskSessionRepo.find({
      where: { userId: session.userId, status: 'active' as SessionStatus },
    });
    for (const ts of openTaskSessions) {
      this.emit('time.close_open_sessions', {
        taskId: ts.taskId,
        userId: session.userId,
        orgId: options?.orgId ?? session.organizationId,
      });
    }

    const updated = await this.sessionRepo.findOne({ where: { id: session.id } });
    this.emit('employee.checked_out', {
      userId: session.userId,
      orgId: options?.orgId ?? session.organizationId,
      sessionId: session.id,
      metrics: {
        totalSecs: updated?.totalSecs,
        activeSecs: updated?.activeSecs,
        idleSecs: updated?.idleSecs,
        productivityPct: updated?.productivityPct,
        overtimeSeconds: updated?.overtimeSeconds,
        netOvertimeSeconds: updated?.netOvertimeSeconds,
      },
      autoCheckout: options?.autoCheckout ?? false,
      checkedOutBy: options?.actorUserId ?? null,
    });
    return updated;
  }

  private buildAttendanceStatus(input: {
    hasSessions: boolean;
    holiday: HolidayCalendar | null;
    leave: LeaveRequest | null;
    expectedShiftSecs: number;
    isLate: boolean;
  }): string {
    if (input.holiday && !input.holiday.isWorkingDay && !input.hasSessions) {
      return 'holiday';
    }
    if (input.leave && parseFloat(String(input.leave.dailyFraction ?? '1')) >= 1 && !input.hasSessions) {
      return 'leave';
    }
    if (input.expectedShiftSecs <= 0 && !input.hasSessions) {
      return 'off_day';
    }
    if (!input.hasSessions) return 'absent';
    if (input.isLate) return 'late';
    return 'present';
  }

  private async getSessionsForDay(
    userId: string,
    orgId: string,
    date: string,
  ): Promise<WorkSession[]> {
    return this.sessionRepo.find({
      where: { userId, organizationId: orgId, date },
      order: { checkedInAt: 'ASC' },
    });
  }

  private async buildComplianceSummary(
    userId: string,
    orgId: string,
    date: string,
    timezone: string,
  ) {
    const [sessions, shiftMatch, leave, holiday, locationPolicy, workModePolicy, reconcileLogs] =
      await Promise.all([
      this.getSessionsForDay(userId, orgId, date),
      this.workforcePolicy.resolveShiftForDate(userId, orgId, date),
      this.workforcePolicy.getLeaveForDate(userId, orgId, date),
      this.workforcePolicy.getHolidayForDate(orgId, date),
      this.workforcePolicy.resolveLocationPolicy(userId, orgId),
      this.workforcePolicy.resolveWorkModePolicy(userId, orgId),
      this.reconciliationRepo.find({
        where: { organizationId: orgId, userId },
        order: { createdAt: 'DESC' },
        take: 20,
      }),
    ]);
    await this.enrichSessionsWithActivityMetrics(sessions);

    const shift = shiftMatch?.shift ?? null;
    const shiftWindow = shift
      ? this.workforcePolicy.buildShiftWindow(date, shift, timezone)
      : null;
    const leaveFraction = Math.max(
      0,
      Math.min(1, parseFloat(String(leave?.dailyFraction ?? '0')) || 0),
    );
    const holidayExempt = Boolean(holiday && !holiday.isWorkingDay);
    const expectedShiftSecs = holidayExempt
      ? 0
      : Math.max(
          0,
          Math.round((shiftWindow?.expectedShiftSecs ?? 0) * (1 - leaveFraction)),
        );

    let totalSecs = 0;
    let activeSecs = 0;
    let idleSecs = 0;
    let effectiveWorkSecs = 0;
    let effectiveActiveSecs = 0;
    let effectiveIdleSecs = 0;
    let overtimeSecs = 0;
    let idleOvertimeSecs = 0;
    const now = new Date();

    for (const session of sessions) {
      const sessionStart = new Date(session.checkedInAt);
      const sessionEnd = new Date(session.checkedOutAt ?? now);
      const sessionSecs =
        session.totalSecs != null
          ? session.totalSecs
          : this.sessionDurationSecs(session, now);
      totalSecs += sessionSecs;
      activeSecs += session.activeSecs ?? 0;
      idleSecs += session.idleSecs ?? 0;

      const effectiveSessionSecs =
        holidayExempt || !shiftWindow
          ? 0
          : this.overlapSecs(
              sessionStart,
              sessionEnd,
              shiftWindow.startUtc,
              shiftWindow.endUtc,
            );
      effectiveWorkSecs += effectiveSessionSecs;
      effectiveActiveSecs += this.ratioPortion(
        session.activeSecs,
        effectiveSessionSecs,
        sessionSecs,
      );
      effectiveIdleSecs += this.ratioPortion(
        session.idleSecs,
        effectiveSessionSecs,
        sessionSecs,
      );

      const overtimeSessionSecs =
        shiftWindow == null || holidayExempt
          ? 0
          : Math.max(
              0,
              this.overlapSecs(
                sessionStart,
                sessionEnd,
                shiftWindow.endUtc,
                sessionEnd,
              ),
            );
      overtimeSecs += overtimeSessionSecs;
      idleOvertimeSecs += this.ratioPortion(
        session.idleSecs,
        overtimeSessionSecs,
        sessionSecs,
      );
    }

    const earliestCheckin = sessions[0]?.checkedInAt
      ? new Date(sessions[0].checkedInAt)
      : null;
    const latestCheckout = sessions.length
      ? new Date(sessions[sessions.length - 1].checkedOutAt ?? now)
      : null;
    const lateThreshold = shiftWindow
      ? DateTime.fromJSDate(shiftWindow.startUtc)
          .plus({ minutes: shiftWindow.gracePeriodMins })
          .toJSDate()
      : null;
    const isLate = Boolean(
      earliestCheckin &&
        lateThreshold &&
        earliestCheckin.getTime() > lateThreshold.getTime() &&
        expectedShiftSecs > 0,
    );
    const leftEarly = Boolean(
      latestCheckout &&
        shiftWindow &&
        latestCheckout.getTime() < shiftWindow.endUtc.getTime() &&
        expectedShiftSecs > 0 &&
        leaveFraction < 1,
    );
    const netOvertimeSecs = Math.max(0, overtimeSecs - idleOvertimeSecs);
    const rawProductivityPct =
      activeSecs + idleSecs > 0
        ? Math.round((activeSecs / (activeSecs + idleSecs)) * 100)
        : null;
    const adjustedProductivityPct =
      effectiveActiveSecs + effectiveIdleSecs > 0
        ? Math.round(
            (effectiveActiveSecs / (effectiveActiveSecs + effectiveIdleSecs)) *
              100,
          )
        : rawProductivityPct;
    const missingActivityData =
      totalSecs > 0 && activeSecs === 0 && idleSecs === 0 && sessions.length > 0;
    const incompleteSessionData = sessions.some((s) => !s.checkedOutAt);
    const hadOfflineConflict = reconcileLogs.some(
      (log) => log.status === 'conflict' && log.createdAt.toISOString().slice(0, 10) === date,
    );

    return {
      date,
      timezone,
      shift: shift
        ? {
            id: shift.id,
            name: shift.name,
            timezone: shiftWindow?.timezone ?? shift.timezone,
            startTime: shift.startTime,
            endTime: shift.endTime,
            expectedShiftSecs,
            gracePeriodMins: shiftWindow?.gracePeriodMins ?? shift.gracePeriodMins,
          }
        : null,
      leave: leave
        ? {
            id: leave.id,
            type: leave.type,
            status: leave.status,
            dailyFraction: parseFloat(String(leave.dailyFraction ?? '1')) || 1,
          }
        : null,
      holiday: holiday
        ? {
            id: holiday.id,
            name: holiday.name,
            region: holiday.region,
            isWorkingDay: holiday.isWorkingDay,
          }
        : null,
      locationPolicy: locationPolicy
        ? {
            id: locationPolicy.id,
            name: locationPolicy.name,
            enforceOnCheckin: locationPolicy.enforceOnCheckin,
            enforceOnCheckout: locationPolicy.enforceOnCheckout,
            allowedRadiusKm: parseFloat(String(locationPolicy.allowedRadiusKm ?? '0')) || 0,
          }
        : null,
      workModePolicy: workModePolicy
        ? {
            id: workModePolicy.id,
            name: workModePolicy.name,
            mode: workModePolicy.mode,
            strictLocation: workModePolicy.strictLocation,
            strictTracking: workModePolicy.strictTracking,
          }
        : null,
      sessionCount: sessions.length,
      completedSessionCount: sessions.filter(
        (session) => session.status === 'completed',
      ).length,
      totalSecs,
      activeSecs,
      idleSecs,
      effectiveWorkSecs,
      effectiveActiveSecs,
      effectiveIdleSecs,
      expectedShiftSecs,
      overtimeSecs,
      idleOvertimeSecs,
      netOvertimeSecs,
      isLate,
      leftEarly,
      attendanceStatus: this.buildAttendanceStatus({
        hasSessions: sessions.length > 0,
        holiday,
        leave,
        expectedShiftSecs,
        isLate,
      }),
      productivityPct: rawProductivityPct,
      policyAdjustedProductivityPct: adjustedProductivityPct,
      firstCheckIn: earliestCheckin,
      lastCheckOut: latestCheckout,
      confidenceHints: {
        missingActivityData,
        incompleteSessionData,
        hadOfflineConflict,
      },
    };
  }

  private mapComplianceSummaryRow(
    summary: Awaited<ReturnType<typeof this.buildComplianceSummary>>,
  ) {
    return {
      totalHours: Math.round((summary.totalSecs / 3600) * 100) / 100,
      totalSecs: summary.totalSecs,
      activeHours: Math.round((summary.activeSecs / 3600) * 100) / 100,
      activeSecs: summary.activeSecs,
      idleHours: Math.round((summary.idleSecs / 3600) * 100) / 100,
      idleSecs: summary.idleSecs,
      productivityPct: summary.productivityPct,
      policyAdjustedProductivityPct: summary.policyAdjustedProductivityPct,
      sessionCount: summary.sessionCount,
      completedSessionCount: summary.completedSessionCount,
      attendanceStatus: summary.attendanceStatus,
      expectedShiftSecs: summary.expectedShiftSecs,
      effectiveWorkSecs: summary.effectiveWorkSecs,
      overtimeSecs: summary.overtimeSecs,
      netOvertimeSecs: summary.netOvertimeSecs,
      isLate: summary.isLate,
      leftEarly: summary.leftEarly,
      shift: summary.shift,
      leave: summary.leave,
      holiday: summary.holiday,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKIN)
  async checkin(@Payload() payload: CheckinPayload) {
    try {
      const orgId = payload.orgId ?? '';
      const timezone = payload.timezone ?? 'UTC';
      const today = this.timezoneService.todayInTz(timezone);
      const checkedInAt = new Date();

      const openSession = await this.sessionRepo.findOne({
        where: {
          userId: payload.userId,
          status: In(['active', 'on_break']),
          checkedOutAt: IsNull(),
        },
        order: { checkedInAt: 'DESC' },
      });
      if (openSession) {
        throw new RpcException({
          code: 'ACTIVE_SESSION_EXISTS',
          message:
            'You already have an active work session. Check out before checking in again.',
        });
      }

      const agentPolicy = await this.getOrgAgentPolicy(orgId, payload.userId);
      if (agentPolicy.requireAgentForCheckin) {
        const agentOnline = await this.isAgentOnline(payload.userId, orgId);
        if (!agentOnline) {
          throw new RpcException({
            code: 'AGENT_NOT_RUNNING',
            message: 'Open the desktop agent before checking in.',
          });
        }
      }

      const [shiftMatch, locationPolicy, workModePolicy] = await Promise.all([
        this.workforcePolicy.resolveShiftForDate(payload.userId, orgId, today),
        this.workforcePolicy.resolveLocationPolicy(payload.userId, orgId),
        this.workforcePolicy.resolveWorkModePolicy(payload.userId, orgId),
      ]);
      const locationCheck = this.workforcePolicy.validateLocation(
        locationPolicy,
        workModePolicy,
        { lat: payload.lat, lng: payload.lng },
        'checkin',
      );
      const overrideApplied =
        locationCheck.status === 'rejected' &&
        payload.force === true &&
        this.canOverridePolicy(payload.authRole);
      if (locationCheck.status === 'rejected' && !overrideApplied) {
        throw new RpcException({
          code: 'LOCATION_OUT_OF_RANGE',
          message: 'Check-in not allowed outside assigned location range',
        });
      }
      const shift = shiftMatch?.shift ?? null;
      const shiftWindow = shift
        ? this.workforcePolicy.buildShiftWindow(today, shift, timezone)
        : null;
      const effectiveStartTime = shiftWindow
        ? new Date(
            Math.max(checkedInAt.getTime(), shiftWindow.startUtc.getTime()),
          )
        : checkedInAt;
      const isLate = Boolean(
        shiftWindow &&
          checkedInAt.getTime() >
            DateTime.fromJSDate(shiftWindow.startUtc)
              .plus({ minutes: shiftWindow.gracePeriodMins })
              .toJSDate()
              .getTime(),
      );

      const session = await this.sessionRepo.save(
        this.sessionRepo.create({
          userId: payload.userId,
          organizationId: orgId,
          status: 'active',
          checkedInAt,
          effectiveStartTime,
          date: today,
          ipAddress: payload.ipAddress ?? null,
          agentVersion: payload.agentVersion ?? null,
          shiftId: shift?.id ?? null,
          shiftName: shift?.name ?? null,
          shiftTimezone: shiftWindow?.timezone ?? shift?.timezone ?? null,
          shiftStartLocal: shift?.startTime ?? null,
          shiftEndLocal: shift?.endTime ?? null,
          expectedShiftSecs: shiftWindow?.expectedShiftSecs ?? null,
          isLate,
          checkInLat:
            payload.lat != null && Number.isFinite(payload.lat)
              ? String(payload.lat)
              : null,
          checkInLng:
            payload.lng != null && Number.isFinite(payload.lng)
              ? String(payload.lng)
              : null,
          locationValidationStatus: overrideApplied
            ? 'override'
            : locationCheck.status,
          locationOverrideBy: overrideApplied ? payload.userId : null,
          locationOverrideReason: overrideApplied
            ? payload.overrideReason?.trim() || 'Manager override'
            : null,
        }),
      );

      this.emit('employee.checked_in', {
        userId: payload.userId,
        orgId: payload.orgId,
        sessionId: session.id,
        checkedInAt,
        locationValidationStatus: session.locationValidationStatus,
        isLate: session.isLate,
        shiftId: session.shiftId,
      });
      return session;
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.error(
        `Checkin failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message:
          'Check-in failed. Ensure time-svc database (rwptms_time) is running and reachable.',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKOUT)
  async checkout(@Payload() payload: CheckoutPayload) {
    try {
      const orgId = payload.orgId ?? '';
      const timezone = payload.timezone?.trim() || 'UTC';
      const qb = this.sessionRepo
        .createQueryBuilder('s')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.status IN (:...statuses)', {
          statuses: ['active', 'on_break'],
        })
        .orderBy('s.checkedInAt', 'DESC')
        .take(1);
      if (orgId) {
        qb.andWhere('s.organizationId = :orgId', { orgId });
      } else {
        qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
          empty: '',
        });
      }
      let session = await qb.getOne();
      if (!session) {
        session = await this.sessionRepo
          .createQueryBuilder('s')
          .where('s.userId = :userId', { userId: payload.userId })
          .andWhere('s.status IN (:...statuses)', {
            statuses: ['active', 'on_break'],
          })
          .orderBy('s.checkedInAt', 'DESC')
          .getOne();
      }
      if (!session) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message:
            'No active work session found. Check in first, or you may already be checked out.',
        });
      }

      const requestedCheckoutAt = payload.checkoutAt
        ? new Date(payload.checkoutAt)
        : new Date();
      const checkedOutAt = this.enforceSameDayCheckout(
        session,
        requestedCheckoutAt,
        timezone,
      );

      const [locationPolicy, workModePolicy] = await Promise.all([
        this.workforcePolicy.resolveLocationPolicy(payload.userId, orgId),
        this.workforcePolicy.resolveWorkModePolicy(payload.userId, orgId),
      ]);
      const locationCheck = this.workforcePolicy.validateLocation(
        locationPolicy,
        workModePolicy,
        { lat: payload.lat, lng: payload.lng },
        'checkout',
      );
      const overrideApplied =
        locationCheck.status === 'rejected' &&
        payload.force === true &&
        this.canOverridePolicy(payload.authRole);
      if (locationCheck.status === 'rejected' && !overrideApplied) {
        throw new RpcException({
          code: 'LOCATION_OUT_OF_RANGE',
          message: 'Check-out not allowed outside assigned location range',
        });
      }

      await this.sessionRepo.update(session.id, {
        checkOutLat:
          payload.lat != null && Number.isFinite(payload.lat)
            ? String(payload.lat)
            : null,
        checkOutLng:
          payload.lng != null && Number.isFinite(payload.lng)
            ? String(payload.lng)
            : null,
        locationValidationStatus: overrideApplied
          ? 'override'
          : session.locationValidationStatus === 'override'
            ? 'override'
            : locationCheck.status === 'not_required'
              ? session.locationValidationStatus
              : locationCheck.status,
        locationOverrideBy: overrideApplied
          ? payload.userId
          : session.locationOverrideBy,
        locationOverrideReason: overrideApplied
          ? payload.overrideReason?.trim() || 'Manager override'
          : session.locationOverrideReason,
      });

      const updated = await this.finalizeSessionCheckout(session, checkedOutAt, {
        actorUserId: payload.userId,
        orgId: payload.orgId,
        autoCheckout: payload.autoCheckout ?? false,
      });
      return updated;
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.error(
        `Checkout failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message:
          'Check-out failed. Ensure time-svc database is running and reachable.',
      });
    }
  }

  @Cron('*/5 * * * *')
  async autoCheckoutOpenSessionsAtMidnight() {
    const lockRow = (await this.dataSource.query(
      'SELECT pg_try_advisory_lock($1) AS acquired',
      [this.autoCheckoutLockKey],
    )) as Array<{ acquired?: boolean }>;
    const lockAcquired = Boolean(lockRow?.[0]?.acquired);
    if (!lockAcquired) {
      return;
    }
    try {
    const orgIds = await this.listOrgsWithOpenSessions();
    if (orgIds.length === 0) {
      this.orgAutoCheckoutSchedule.clear();
      return;
    }
    const orgTimezoneMap = await this.getOrgTimezoneMap(orgIds);
    const nowMs = Date.now();
    const dueOrgIds: string[] = [];

    for (const orgId of orgIds) {
      const timezone = orgTimezoneMap.get(orgId) ?? 'UTC';
      const cached = this.orgAutoCheckoutSchedule.get(orgId);
      const nextAutoCheckoutAtMs =
        !cached || cached.timezone !== timezone
          ? this.computeNextOrgAutoCheckoutAtMs(timezone)
          : cached.nextAutoCheckoutAtMs;
      this.orgAutoCheckoutSchedule.set(orgId, { timezone, nextAutoCheckoutAtMs });
      if (nowMs >= nextAutoCheckoutAtMs) {
        dueOrgIds.push(orgId);
      }
    }
    if (dueOrgIds.length === 0) return;

    const openSessions = await this.sessionRepo.find({
      where: {
        organizationId: In(dueOrgIds),
        status: In(['active', 'on_break']),
        checkedOutAt: IsNull(),
      },
      order: { checkedInAt: 'ASC' },
    });
    if (openSessions.length === 0) {
      for (const orgId of dueOrgIds) {
        const timezone = orgTimezoneMap.get(orgId) ?? 'UTC';
        this.orgAutoCheckoutSchedule.set(orgId, {
          timezone,
          nextAutoCheckoutAtMs: this.computeNextOrgAutoCheckoutAtMs(
            timezone,
            new Date(nowMs + 1000),
          ),
        });
      }
      return;
    }

    const failures: string[] = [];
    for (const session of openSessions) {
      const orgTimezone = orgTimezoneMap.get(session.organizationId) ?? 'UTC';
      const orgToday = this.timezoneService.todayInTz(orgTimezone);
      if (orgToday === session.date) {
        continue;
      }
      const forcedAt = this.enforceSameDayCheckout(
        session,
        new Date(),
        orgTimezone,
      );
      let completed = false;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          await this.finalizeSessionCheckout(session, forcedAt, {
            autoCheckout: true,
            orgId: session.organizationId,
          });
          completed = true;
          break;
        } catch (err) {
          if (attempt === 3) {
            failures.push(session.id);
            this.logger.warn(
              `Auto checkout failed for ${session.id} after retries: ${err instanceof Error ? err.message : String(err)}`,
            );
          }
        }
      }
      if (!completed) {
        continue;
      }
    }
    for (const orgId of dueOrgIds) {
      const timezone = orgTimezoneMap.get(orgId) ?? 'UTC';
      this.orgAutoCheckoutSchedule.set(orgId, {
        timezone,
        nextAutoCheckoutAtMs: this.computeNextOrgAutoCheckoutAtMs(
          timezone,
          new Date(nowMs + 1000),
        ),
      });
    }
    if (failures.length > 0) {
      this.logger.warn(
        `Auto checkout partial failure: ${failures.length}/${openSessions.length}`,
      );
    }
    } finally {
      await this.dataSource.query('SELECT pg_advisory_unlock($1)', [
        this.autoCheckoutLockKey,
      ]);
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_SHIFTS)
  async listShifts(@Payload() payload: ListByOrgPayload) {
    return this.shiftRepo.find({
      where: { organizationId: payload.orgId },
      order: { createdAt: 'DESC' },
    });
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_SHIFT)
  async createShift(
    @Payload()
    payload: ListByOrgPayload & {
      name: string;
      startTime: string;
      endTime: string;
      timezone?: string;
      expectedHours?: number;
      gracePeriodMins?: number;
      workdays?: number[];
      isActive?: boolean;
    },
  ) {
    return this.shiftRepo.save(
      this.shiftRepo.create({
        organizationId: payload.orgId,
        name: payload.name.trim(),
        startTime: payload.startTime.trim(),
        endTime: payload.endTime.trim(),
        timezone: payload.timezone?.trim() || 'UTC',
        expectedHours: String(payload.expectedHours ?? 8),
        gracePeriodMins: Math.max(0, payload.gracePeriodMins ?? 0),
        workdays: WorkforcePolicyService.normalizeWorkdays(payload.workdays),
        isActive: payload.isActive ?? true,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.UPDATE_SHIFT)
  async updateShift(
    @Payload()
    payload: ListByOrgPayload & { id: string } & Record<
        string,
        string | number | boolean | number[] | undefined
      >,
  ) {
    const shift = await this.shiftRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!shift) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Shift not found' });
    }
    if (payload.name != null) shift.name = String(payload.name).trim();
    if (payload.startTime != null)
      shift.startTime = String(payload.startTime).trim();
    if (payload.endTime != null) shift.endTime = String(payload.endTime).trim();
    if (payload.timezone != null)
      shift.timezone = String(payload.timezone).trim() || 'UTC';
    if (payload.expectedHours != null)
      shift.expectedHours = String(payload.expectedHours);
    if (payload.gracePeriodMins != null)
      shift.gracePeriodMins = Math.max(0, Number(payload.gracePeriodMins) || 0);
    if (Array.isArray(payload.workdays))
      shift.workdays = WorkforcePolicyService.normalizeWorkdays(
        payload.workdays as number[],
      );
    if (payload.isActive != null) shift.isActive = Boolean(payload.isActive);
    return this.shiftRepo.save(shift);
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_SHIFT)
  async deleteShift(@Payload() payload: ListByOrgPayload & { id: string }) {
    const shift = await this.shiftRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!shift) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Shift not found' });
    }
    shift.isActive = false;
    await this.shiftRepo.save(shift);
    // Cascade: any assignment that pointed to this shift becomes useless.
    // We deactivate them so listing endpoints stay clean and the org-default
    // resolver (rank 1) won't keep returning a stale row.
    const cascade = await this.shiftAssignmentRepo
      .createQueryBuilder()
      .update()
      .set({ isActive: false })
      .where('organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('shift_id = :shiftId', { shiftId: shift.id })
      .andWhere('is_active = true')
      .execute();
    return {
      success: true,
      deactivatedAssignments: Number(cascade.affected ?? 0),
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_SHIFT_ASSIGNMENTS)
  async listShiftAssignments(@Payload() payload: ListByOrgPayload) {
    const qb = this.shiftAssignmentRepo
      .createQueryBuilder('a')
      .where('a.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('a.created_at', 'DESC');
    if (payload.userIdFilter) {
      qb.andWhere('a.user_id = :userId', { userId: payload.userIdFilter });
    }
    if (payload.teamId) {
      qb.andWhere('a.team_id = :teamId', { teamId: payload.teamId });
    }
    const rows = await qb.getMany();
    // Decorate with a derived `scope` field so the FE can render the right
    // badge (Default / Team / User) without re-deriving the rule.
    return rows.map((row) => ({
      ...row,
      scope: row.userId
        ? ('user' as const)
        : row.teamId
          ? ('team' as const)
          : ('org_default' as const),
    }));
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_SHIFT_ASSIGNMENT)
  async createShiftAssignment(
    @Payload()
    payload: ListByOrgPayload & {
      shiftId: string;
      targetUserId?: string;
      teamId?: string;
      startDate?: string;
      endDate?: string;
      isActive?: boolean;
    },
  ) {
    const targetUserId = payload.targetUserId?.trim() || null;
    const teamId = payload.teamId?.trim() || null;
    // Enforce the single-default invariant: only one active org-wide
    // assignment (userId AND teamId both null) per organization.
    if (targetUserId == null && teamId == null) {
      await this.shiftAssignmentRepo
        .createQueryBuilder()
        .update()
        .set({ isActive: false })
        .where('organization_id = :orgId', { orgId: payload.orgId })
        .andWhere('user_id IS NULL')
        .andWhere('team_id IS NULL')
        .andWhere('is_active = true')
        .execute();
    }
    return this.shiftAssignmentRepo.save(
      this.shiftAssignmentRepo.create({
        organizationId: payload.orgId,
        shiftId: payload.shiftId,
        userId: targetUserId,
        teamId,
        startDate: payload.startDate?.trim() || null,
        endDate: payload.endDate?.trim() || null,
        isActive: payload.isActive ?? true,
      }),
    );
  }

  // ---------- Org-default shift endpoints ----------

  @MessagePattern(NATS_PATTERNS.TIME.GET_DEFAULT_SHIFT)
  async getDefaultShift(@Payload() payload: ListByOrgPayload) {
    const result = await this.workforcePolicy.getOrgDefault(payload.orgId);
    if (!result) return { hasDefault: false, assignment: null, shift: null };
    return {
      hasDefault: true,
      assignment: result.assignment,
      shift: result.shift,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.SET_DEFAULT_SHIFT)
  async setDefaultShift(
    @Payload() payload: ListByOrgPayload & { shiftId: string },
  ) {
    const shiftId = payload.shiftId?.trim();
    if (!shiftId) {
      throw new RpcException({
        code: 'VALIDATION_FAILED',
        message: 'shiftId is required',
      });
    }
    const previous = await this.workforcePolicy.getOrgDefault(payload.orgId);
    const result = await this.workforcePolicy.setOrgDefault(
      payload.orgId,
      shiftId,
    );
    if (!result.ok) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Shift not found or inactive',
      });
    }
    this.emit('audit.log', {
      orgId: payload.orgId,
      userId: payload.userId,
      action: 'set_default_shift',
      resourceType: 'shift_assignment',
      resourceId: result.assignment.id,
      oldValues: previous
        ? {
            assignmentId: previous.assignment.id,
            shiftId: previous.shift.id,
            shiftName: previous.shift.name,
          }
        : null,
      newValues: {
        assignmentId: result.assignment.id,
        shiftId: result.shift.id,
        shiftName: result.shift.name,
        startTime: result.shift.startTime,
        endTime: result.shift.endTime,
        timezone: result.shift.timezone,
        workdays: result.shift.workdays,
      },
      timestamp: new Date().toISOString(),
    });
    return {
      hasDefault: true,
      assignment: result.assignment,
      shift: result.shift,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.CLEAR_DEFAULT_SHIFT)
  async clearDefaultShift(@Payload() payload: ListByOrgPayload) {
    const previous = await this.workforcePolicy.getOrgDefault(payload.orgId);
    const result = await this.workforcePolicy.clearOrgDefault(payload.orgId);
    if (previous) {
      this.emit('audit.log', {
        orgId: payload.orgId,
        userId: payload.userId,
        action: 'clear_default_shift',
        resourceType: 'shift_assignment',
        resourceId: previous.assignment.id,
        oldValues: {
          assignmentId: previous.assignment.id,
          shiftId: previous.shift.id,
          shiftName: previous.shift.name,
        },
        newValues: null,
        timestamp: new Date().toISOString(),
      });
    }
    return { success: true, cleared: result.cleared };
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_SHIFT_ASSIGNMENT)
  async deleteShiftAssignment(
    @Payload() payload: ListByOrgPayload & { id: string },
  ) {
    const row = await this.shiftAssignmentRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Shift assignment not found',
      });
    }
    row.isActive = false;
    await this.shiftAssignmentRepo.save(row);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_LOCATION_POLICIES)
  async listLocationPolicies(@Payload() payload: ListByOrgPayload) {
    const qb = this.locationPolicyRepo
      .createQueryBuilder('p')
      .where('p.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('p.created_at', 'DESC');
    if (payload.userIdFilter) {
      qb.andWhere('p.user_id = :userId', { userId: payload.userIdFilter });
    }
    if (payload.teamId) {
      qb.andWhere('p.team_id = :teamId', { teamId: payload.teamId });
    }
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_LOCATION_POLICY)
  async createLocationPolicy(
    @Payload()
    payload: ListByOrgPayload & {
      name: string;
      targetUserId?: string;
      teamId?: string;
      allowedLocationLat: number;
      allowedLocationLng: number;
      allowedRadiusKm?: number;
      enforceOnCheckin?: boolean;
      enforceOnCheckout?: boolean;
      isActive?: boolean;
    },
  ) {
    return this.locationPolicyRepo.save(
      this.locationPolicyRepo.create({
        organizationId: payload.orgId,
        name: payload.name.trim(),
        userId: payload.targetUserId ?? null,
        teamId: payload.teamId ?? null,
        allowedLocationLat: String(payload.allowedLocationLat),
        allowedLocationLng: String(payload.allowedLocationLng),
        allowedRadiusKm: String(payload.allowedRadiusKm ?? 2),
        enforceOnCheckin: payload.enforceOnCheckin ?? true,
        enforceOnCheckout: payload.enforceOnCheckout ?? false,
        isActive: payload.isActive ?? true,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.UPDATE_LOCATION_POLICY)
  async updateLocationPolicy(
    @Payload()
    payload: ListByOrgPayload &
      { id: string } & Record<string, string | number | boolean | undefined>,
  ) {
    const policy = await this.locationPolicyRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!policy) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Location policy not found',
      });
    }
    if (payload.name != null) policy.name = String(payload.name).trim();
    if (payload.targetUserId !== undefined) {
      policy.userId = payload.targetUserId ? String(payload.targetUserId) : null;
    }
    if (payload.teamId !== undefined) {
      policy.teamId = payload.teamId ? String(payload.teamId) : null;
    }
    if (payload.allowedLocationLat != null) {
      policy.allowedLocationLat = String(payload.allowedLocationLat);
    }
    if (payload.allowedLocationLng != null) {
      policy.allowedLocationLng = String(payload.allowedLocationLng);
    }
    if (payload.allowedRadiusKm != null) {
      policy.allowedRadiusKm = String(payload.allowedRadiusKm);
    }
    if (payload.enforceOnCheckin != null) {
      policy.enforceOnCheckin = Boolean(payload.enforceOnCheckin);
    }
    if (payload.enforceOnCheckout != null) {
      policy.enforceOnCheckout = Boolean(payload.enforceOnCheckout);
    }
    if (payload.isActive != null) policy.isActive = Boolean(payload.isActive);
    return this.locationPolicyRepo.save(policy);
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_LOCATION_POLICY)
  async deleteLocationPolicy(
    @Payload() payload: ListByOrgPayload & { id: string },
  ) {
    const policy = await this.locationPolicyRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!policy) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Location policy not found',
      });
    }
    policy.isActive = false;
    await this.locationPolicyRepo.save(policy);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_WORK_MODE_POLICIES)
  async listWorkModePolicies(@Payload() payload: ListByOrgPayload) {
    const qb = this.workModePolicyRepo
      .createQueryBuilder('p')
      .where('p.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('p.created_at', 'DESC');
    if (payload.userIdFilter) {
      qb.andWhere('p.user_id = :userId', { userId: payload.userIdFilter });
    }
    if (payload.teamId) {
      qb.andWhere('p.team_id = :teamId', { teamId: payload.teamId });
    }
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_WORK_MODE_POLICY)
  async createWorkModePolicy(
    @Payload()
    payload: ListByOrgPayload & {
      name: string;
      mode: 'office' | 'remote' | 'hybrid';
      targetUserId?: string;
      teamId?: string;
      strictLocation?: boolean;
      strictTracking?: boolean;
      isActive?: boolean;
    },
  ) {
    return this.workModePolicyRepo.save(
      this.workModePolicyRepo.create({
        organizationId: payload.orgId,
        name: payload.name.trim(),
        mode: payload.mode,
        userId: payload.targetUserId ?? null,
        teamId: payload.teamId ?? null,
        strictLocation: payload.strictLocation ?? payload.mode === 'office',
        strictTracking: payload.strictTracking ?? true,
        isActive: payload.isActive ?? true,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.UPDATE_WORK_MODE_POLICY)
  async updateWorkModePolicy(
    @Payload()
    payload: ListByOrgPayload &
      { id: string } & Record<string, string | boolean | undefined>,
  ) {
    const policy = await this.workModePolicyRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!policy) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Work mode policy not found',
      });
    }
    if (payload.name != null) policy.name = String(payload.name).trim();
    if (payload.mode != null) {
      policy.mode = payload.mode as WorkModePolicy['mode'];
    }
    if (payload.targetUserId !== undefined) {
      policy.userId = payload.targetUserId ? String(payload.targetUserId) : null;
    }
    if (payload.teamId !== undefined) {
      policy.teamId = payload.teamId ? String(payload.teamId) : null;
    }
    if (payload.strictLocation != null) {
      policy.strictLocation = Boolean(payload.strictLocation);
    }
    if (payload.strictTracking != null) {
      policy.strictTracking = Boolean(payload.strictTracking);
    }
    if (payload.isActive != null) policy.isActive = Boolean(payload.isActive);
    return this.workModePolicyRepo.save(policy);
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_WORK_MODE_POLICY)
  async deleteWorkModePolicy(
    @Payload() payload: ListByOrgPayload & { id: string },
  ) {
    const policy = await this.workModePolicyRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!policy) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Work mode policy not found',
      });
    }
    policy.isActive = false;
    await this.workModePolicyRepo.save(policy);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_LEAVE_REQUESTS)
  async listLeaveRequests(
    @Payload()
    payload: ListByOrgPayload & { status?: string; targetUserId?: string },
  ) {
    const targetUserId =
      this.canOverridePolicy(payload.authRole) && payload.targetUserId
        ? payload.targetUserId
        : payload.userId;
    const qb = this.leaveRepo
      .createQueryBuilder('l')
      .where('l.organization_id = :orgId', { orgId: payload.orgId })
      .andWhere('l.user_id = :userId', { userId: targetUserId })
      .orderBy('l.created_at', 'DESC');
    if (payload.date) {
      qb.andWhere('l.start_date <= :date', { date: payload.date }).andWhere(
        'l.end_date >= :date',
        { date: payload.date },
      );
    }
    if (payload.status) {
      qb.andWhere('l.status = :status', { status: payload.status });
    }
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_LEAVE_REQUEST)
  async createLeaveRequest(
    @Payload()
    payload: ListByOrgPayload & {
      startDate: string;
      endDate: string;
      type: string;
      reason?: string;
      dailyFraction?: number;
      targetUserId?: string;
    },
  ) {
    const targetUserId =
      this.canOverridePolicy(payload.authRole) && payload.targetUserId
        ? payload.targetUserId
        : payload.userId;
    const saved = await this.leaveRepo.save(
      this.leaveRepo.create({
        organizationId: payload.orgId,
        userId: targetUserId,
        startDate: payload.startDate.trim(),
        endDate: payload.endDate.trim(),
        type: payload.type as LeaveRequest['type'],
        status: 'pending',
        reason: payload.reason?.trim() || null,
        dailyFraction: String(payload.dailyFraction ?? 1),
      }),
    );
    this.emit('leave.request_created', {
      leaveRequestId: saved.id,
      userId: saved.userId,
      orgId: saved.organizationId,
      type: saved.type,
      startDate: saved.startDate,
      endDate: saved.endDate,
      reason: saved.reason,
      submittedBy: payload.userId,
      createdAt: saved.createdAt?.toISOString?.() ?? new Date().toISOString(),
    });
    return saved;
  }

  @MessagePattern(NATS_PATTERNS.TIME.UPDATE_LEAVE_REQUEST)
  async updateLeaveRequest(
    @Payload()
    payload: ListByOrgPayload & {
      id: string;
      status?: string;
      /** @deprecated Rejected — use managerNote for manager review text. */
      reason?: string;
      managerNote?: string;
      dailyFraction?: number;
    },
  ) {
    if (!this.canOverridePolicy(payload.authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers/admins can update leave requests',
      });
    }
    const leave = await this.leaveRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!leave) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Leave request not found',
      });
    }
    if (payload.reason != null) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message:
          'Leave request reason cannot be modified after submission. Use managerNote for review comments.',
      });
    }
    if (payload.managerNote != null) {
      leave.managerNote = payload.managerNote.trim() || null;
    }
    if (payload.dailyFraction != null) {
      leave.dailyFraction = String(payload.dailyFraction);
    }
    const previousStatus = leave.status;
    if (payload.status != null) {
      leave.status = payload.status as LeaveRequest['status'];
      if (payload.status === 'approved' || payload.status === 'rejected') {
        leave.approvedBy = payload.userId;
        leave.approvedAt = new Date();
      }
    }
    const saved = await this.leaveRepo.save(leave);
    if (
      payload.status != null &&
      (payload.status === 'approved' || payload.status === 'rejected') &&
      previousStatus !== payload.status
    ) {
      this.emit('leave.request_reviewed', {
        leaveRequestId: saved.id,
        userId: saved.userId,
        orgId: saved.organizationId,
        status: saved.status,
        reviewedBy: payload.userId,
        type: saved.type,
        startDate: saved.startDate,
        endDate: saved.endDate,
        managerNote: saved.managerNote,
        reviewedAt: saved.approvedAt?.toISOString?.() ?? new Date().toISOString(),
      });
    }
    return saved;
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_LEAVE_REQUEST)
  async deleteLeaveRequest(
    @Payload() payload: ListByOrgPayload & { id: string },
  ) {
    const leave = await this.leaveRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!leave) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Leave request not found',
      });
    }
    if (
      leave.userId !== payload.userId &&
      !this.canOverridePolicy(payload.authRole)
    ) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied' });
    }
    const deletedByManager =
      leave.userId !== payload.userId &&
      this.canOverridePolicy(payload.authRole);
    await this.leaveRepo.remove(leave);
    if (deletedByManager) {
      this.emit('leave.request_deleted', {
        leaveRequestId: leave.id,
        userId: leave.userId,
        orgId: leave.organizationId,
        deletedBy: payload.userId,
        type: leave.type,
        startDate: leave.startDate,
        endDate: leave.endDate,
        reason: leave.reason,
        status: leave.status,
        deletedAt: new Date().toISOString(),
      });
    }
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_HOLIDAYS)
  async listHolidays(
    @Payload() payload: ListByOrgPayload & { from?: string; to?: string },
  ) {
    const qb = this.holidayRepo
      .createQueryBuilder('h')
      .where('h.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('h.date', 'ASC');
    if (payload.from) qb.andWhere('h.date >= :from', { from: payload.from });
    if (payload.to) qb.andWhere('h.date <= :to', { to: payload.to });
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_HOLIDAY)
  async createHoliday(
    @Payload()
    payload: ListByOrgPayload & {
      date: string;
      name: string;
      region?: string;
      isWorkingDay?: boolean;
    },
  ) {
    return this.holidayRepo.save(
      this.holidayRepo.create({
        organizationId: payload.orgId,
        date: payload.date.trim(),
        name: payload.name.trim(),
        region: payload.region?.trim() || null,
        isWorkingDay: payload.isWorkingDay ?? false,
      }),
    );
  }

  @MessagePattern(NATS_PATTERNS.TIME.UPDATE_HOLIDAY)
  async updateHoliday(
    @Payload()
    payload: ListByOrgPayload &
      { id: string } & Record<string, string | boolean | undefined>,
  ) {
    const holiday = await this.holidayRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!holiday) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Holiday not found',
      });
    }
    if (payload.date != null) holiday.date = String(payload.date).trim();
    if (payload.name != null) holiday.name = String(payload.name).trim();
    if (payload.region !== undefined) {
      holiday.region = payload.region ? String(payload.region).trim() : null;
    }
    if (payload.isWorkingDay != null) {
      holiday.isWorkingDay = Boolean(payload.isWorkingDay);
    }
    return this.holidayRepo.save(holiday);
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_HOLIDAY)
  async deleteHoliday(@Payload() payload: ListByOrgPayload & { id: string }) {
    const holiday = await this.holidayRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!holiday) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Holiday not found' });
    }
    await this.holidayRepo.remove(holiday);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_ATTENDANCE_DISPUTES)
  async listAttendanceDisputes(@Payload() payload: DisputePayload) {
    const elevated = this.canOverridePolicy(payload.authRole);
    const qb = this.attendanceDisputeRepo
      .createQueryBuilder('d')
      .where('d.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('d.created_at', 'DESC');
    if (elevated) {
      if (payload.userIdFilter) {
        qb.andWhere('d.user_id = :uid', { uid: payload.userIdFilter });
      }
    } else {
      qb.andWhere('d.user_id = :uid', { uid: payload.userId });
    }
    if (payload.status) qb.andWhere('d.status = :status', { status: payload.status });
    if (payload.date) qb.andWhere('d.date = :date', { date: payload.date });
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.TIME.CREATE_ATTENDANCE_DISPUTE)
  async createAttendanceDispute(
    @Payload()
    payload: DisputePayload & {
      date: string;
    },
  ) {
    if (!payload.reason?.trim() || !payload.category?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'category and reason are required',
      });
    }
    const rec = await this.attendanceDisputeRepo.save(
      this.attendanceDisputeRepo.create({
        organizationId: payload.orgId,
        userId: payload.userId,
        date: payload.date,
        category: payload.category.trim(),
        reason: payload.reason.trim(),
        workSessionId: payload.workSessionId ?? null,
        status: 'pending',
      }),
    );
    await this.attendanceDisputeAuditRepo.save(
      this.attendanceDisputeAuditRepo.create({
        disputeId: rec.id,
        actorUserId: payload.userId,
        action: 'created',
        payload: {
          category: rec.category,
          reason: rec.reason,
          workSessionId: rec.workSessionId,
        },
      }),
    );
    this.emit('attendance.dispute_created', {
      disputeId: rec.id,
      userId: rec.userId,
      orgId: rec.organizationId,
      category: rec.category,
      date: rec.date,
      reason: rec.reason,
      submittedBy: payload.userId,
      createdAt: rec.createdAt?.toISOString?.() ?? new Date().toISOString(),
    });
    return rec;
  }

  @MessagePattern(NATS_PATTERNS.TIME.REVIEW_ATTENDANCE_DISPUTE)
  async reviewAttendanceDispute(
    @Payload()
    payload: DisputePayload & { id: string },
  ) {
    if (!this.canOverridePolicy(payload.authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers/admins can review disputes',
      });
    }
    const dispute = await this.attendanceDisputeRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!dispute) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Dispute not found',
      });
    }
    if (dispute.userId === payload.userId) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You cannot review your own dispute',
      });
    }
    if (!payload.status || !['approved', 'rejected', 'under_review'].includes(payload.status)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'status must be approved, rejected, or under_review',
      });
    }
    if (
      payload.status === 'rejected' &&
      !(payload.managerNote?.trim())
    ) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'managerNote is required when rejecting',
      });
    }
    const nextStatus = payload.status as AttendanceDispute['status'];
    const previousStatus = dispute.status;
    const allowedFrom = new Set(['pending', 'under_review']);
    if (['approved', 'rejected'].includes(nextStatus)) {
      if (!allowedFrom.has(previousStatus)) {
        throw new RpcException({
          code: 'CONFLICT',
          message: `Cannot ${nextStatus} dispute in status ${previousStatus}`,
        });
      }
    } else if (nextStatus === 'under_review' && previousStatus !== 'pending') {
      throw new RpcException({
        code: 'CONFLICT',
        message: 'under_review is only allowed from pending',
      });
    }
    dispute.status = nextStatus;
    dispute.managerNote = payload.managerNote?.trim() || null;
    dispute.reviewedBy = payload.userId;
    dispute.reviewedAt = new Date();
    const updated = await this.attendanceDisputeRepo.save(dispute);
    await this.attendanceDisputeAuditRepo.save(
      this.attendanceDisputeAuditRepo.create({
        disputeId: dispute.id,
        actorUserId: payload.userId,
        action: 'reviewed',
        payload: {
          status: dispute.status,
          managerNote: dispute.managerNote,
        },
      }),
    );
    this.emit('attendance.dispute_reviewed', {
      disputeId: updated.id,
      userId: updated.userId,
      orgId: updated.organizationId,
      status: updated.status,
      reviewedBy: payload.userId,
      category: updated.category,
      date: updated.date,
      managerNote: updated.managerNote,
      reviewedAt: updated.reviewedAt?.toISOString?.() ?? new Date().toISOString(),
    });
    this.emit('audit.log', {
      orgId: updated.organizationId,
      userId: payload.userId,
      action: 'review_attendance_dispute',
      resourceType: 'attendance_dispute',
      resourceId: updated.id,
      oldValues: { status: previousStatus },
      newValues: {
        status: updated.status,
        managerNote: updated.managerNote,
        reviewedBy: updated.reviewedBy,
      },
      timestamp: new Date().toISOString(),
    });
    return updated;
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_ATTENDANCE_DISPUTE)
  async deleteAttendanceDispute(
    @Payload() payload: DisputePayload & { id: string },
  ) {
    const dispute = await this.attendanceDisputeRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!dispute) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Dispute not found' });
    }
    if (
      dispute.userId !== payload.userId &&
      !this.canOverridePolicy(payload.authRole)
    ) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied' });
    }
    await this.attendanceDisputeRepo.remove(dispute);
    await this.attendanceDisputeAuditRepo.save(
      this.attendanceDisputeAuditRepo.create({
        disputeId: payload.id,
        actorUserId: payload.userId,
        action: 'deleted',
        payload: {},
      }),
    );
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.TIME.RECONCILE_OFFLINE_SESSION)
  async reconcileOfflineSession(
    @Payload()
    payload: ListByOrgPayload & {
      workSessionId?: string;
      syncStartedAt?: string;
      syncEndedAt?: string;
      recordsCount?: number;
      clientClockDriftMs?: number;
      forceApply?: boolean;
      reason?: string;
      events?: Array<Record<string, unknown>>;
    },
  ) {
    const syncStartedAt = payload.syncStartedAt
      ? new Date(payload.syncStartedAt)
      : null;
    const syncEndedAt = payload.syncEndedAt ? new Date(payload.syncEndedAt) : null;
    const active = await this.sessionRepo.findOne({
      where: { userId: payload.userId, checkedOutAt: IsNull() },
      order: { checkedInAt: 'DESC' },
    });
    const conflict = Boolean(
      syncStartedAt &&
        active?.checkedInAt &&
        syncStartedAt.getTime() < new Date(active.checkedInAt).getTime() &&
        !payload.forceApply,
    );
    const rec = await this.reconciliationRepo.save(
      this.reconciliationRepo.create({
        organizationId: payload.orgId,
        userId: payload.userId,
        workSessionId: payload.workSessionId ?? active?.id ?? null,
        syncStartedAt,
        syncEndedAt,
        recordsCount: Math.max(0, payload.recordsCount ?? payload.events?.length ?? 0),
        status: conflict ? 'conflict' : 'applied',
        conflictReason: conflict ? payload.reason?.trim() || 'session_overlap' : null,
        clientClockDriftMs: payload.clientClockDriftMs ?? null,
        payload: { events: payload.events ?? [] },
      }),
    );
    return {
      ok: !conflict,
      status: rec.status,
      reconciliationId: rec.id,
      reason: rec.conflictReason,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.LIST_RECONCILIATION_LOGS)
  async listReconciliationLogs(@Payload() payload: ListByOrgPayload) {
    const elevated = this.canOverridePolicy(payload.authRole);
    const targetUserId =
      elevated && payload.userIdFilter ? payload.userIdFilter : payload.userId;
    return this.reconciliationRepo.find({
      where: { organizationId: payload.orgId, userId: targetUserId },
      order: { createdAt: 'DESC' },
      take: 200,
    });
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_COMPLIANCE_SUMMARY)
  async getComplianceSummary(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      targetUserId?: string;
      date?: string;
      timezone?: string;
      authRole?: string;
    },
  ) {
    const targetUserId =
      this.canOverridePolicy(payload.authRole) && payload.targetUserId
        ? payload.targetUserId
        : payload.userId;
    const timezone = payload.timezone?.trim() || 'UTC';
    const date = payload.date?.trim() || this.timezoneService.todayInTz(timezone);
    return this.buildComplianceSummary(targetUserId, payload.orgId, date, timezone);
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_CHECKIN_REQUIREMENTS)
  async getCheckinRequirements(
    @Payload()
    payload: { userId: string; orgId: string; timezone?: string; date?: string },
  ) {
    const timezone = payload.timezone?.trim() || 'UTC';
    const date = payload.date?.trim() || this.timezoneService.todayInTz(timezone);
    const [shiftMatch, locationPolicy, workModePolicy, agentOnline, agentPolicy] =
      await Promise.all([
      this.workforcePolicy.resolveShiftForDate(payload.userId, payload.orgId, date),
      this.workforcePolicy.resolveLocationPolicy(payload.userId, payload.orgId),
      this.workforcePolicy.resolveWorkModePolicy(payload.userId, payload.orgId),
      this.isAgentOnline(payload.userId, payload.orgId),
      this.getOrgAgentPolicy(payload.orgId, payload.userId),
    ]);
    const enforcedByMode =
      workModePolicy?.mode === 'office' || workModePolicy?.strictLocation === true;
    const enforceOnCheckin =
      enforcedByMode && Boolean(locationPolicy?.enforceOnCheckin);
    return {
      date,
      timezone,
      agentRunning: agentOnline,
      requireAgentForCheckin: agentPolicy.requireAgentForCheckin,
      autoCheckoutOnAgentStop: agentPolicy.autoCheckoutOnAgentStop,
      shift: shiftMatch?.shift
        ? {
            id: shiftMatch.shift.id,
            name: shiftMatch.shift.name,
            startTime: shiftMatch.shift.startTime,
            endTime: shiftMatch.shift.endTime,
            gracePeriodMins: shiftMatch.shift.gracePeriodMins,
          }
        : null,
      workMode: workModePolicy
        ? {
            id: workModePolicy.id,
            mode: workModePolicy.mode,
            strictLocation: workModePolicy.strictLocation,
          }
        : null,
      locationRequirement: locationPolicy
        ? {
            policyId: locationPolicy.id,
            name: locationPolicy.name,
            enforceOnCheckin,
            allowedLocationLat: parseFloat(String(locationPolicy.allowedLocationLat)),
            allowedLocationLng: parseFloat(String(locationPolicy.allowedLocationLng)),
            allowedRadiusKm: parseFloat(String(locationPolicy.allowedRadiusKm)),
          }
        : {
            policyId: null,
            enforceOnCheckin: false,
          },
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.BREAK_START)
  async breakStart(@Payload() payload: BreakStartPayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: Not('completed') },
      order: { checkedInAt: 'DESC' },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active work session',
      });
    }

    await this.sessionRepo.update(session.id, { status: 'on_break' });
    const br = await this.breakRepo.save(
      this.breakRepo.create({
        workSessionId: session.id,
        breakType: payload.breakType ?? 'break',
        startedAt: new Date(),
      }),
    );

    this.emit('employee.status', {
      userId: payload.userId,
      orgId: payload.orgId,
      status: 'on_break',
      breakId: br.id,
    });
    return { session, break: br };
  }

  @MessagePattern(NATS_PATTERNS.TIME.BREAK_END)
  async breakEnd(@Payload() payload: BreakEndPayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: 'on_break' },
      order: { checkedInAt: 'DESC' },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No work session on break',
      });
    }

    const openBreak = await this.breakRepo.findOne({
      where: { workSessionId: session.id, endedAt: IsNull() },
    });
    if (!openBreak) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'No open break to end',
      });
    }

    const endedAt = new Date();
    const durationSecs = Math.floor(
      (endedAt.getTime() - new Date(openBreak.startedAt).getTime()) / 1000,
    );
    await this.breakRepo.update(openBreak.id, { endedAt, durationSecs });
    await this.sessionRepo.update(session.id, { status: 'active' });

    this.emit('employee.status', {
      userId: payload.userId,
      orgId: payload.orgId,
      status: 'active',
    });
    const br = await this.breakRepo.findOne({ where: { id: openBreak.id } });
    const sess = await this.sessionRepo.findOne({ where: { id: session.id } });
    return { session: sess, break: br };
  }

  @MessagePattern(NATS_PATTERNS.TIME.START_TASK_TIMER)
  async startTaskTimer(@Payload() payload: TaskTimerPayload) {
    try {
      const today = this.timezoneService.todayInTz('UTC');
      const workSessionQb = this.sessionRepo
        .createQueryBuilder('s')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.date = :today', { today })
        .andWhere('s.status = :status', { status: 'active' })
        .orderBy('s.checkedInAt', 'DESC')
        .take(1);
      const workSession = await workSessionQb.getOne();
      if (!workSession) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message:
            'Work session must be active (not on break, not completed). Check in first.',
        });
      }

      const existingActive = await this.taskSessionRepo.findOne({
        where: { userId: payload.userId, status: 'active' },
      });
      if (existingActive) {
        const now = new Date();
        const segment = Math.floor(
          (now.getTime() - new Date(existingActive.startedAt).getTime()) / 1000,
        );
        await this.taskSessionRepo.update(existingActive.id, {
          status: 'paused',
          pausedAt: now,
          accumulatedSecs:
            (existingActive.accumulatedSecs ?? 0) + Math.max(0, segment),
        });
      }

      const taskSession = await this.taskSessionRepo.save(
        this.taskSessionRepo.create({
          taskId: payload.taskId,
          userId: payload.userId,
          status: 'active',
          startedAt: new Date(),
          notes: payload.notes ?? null,
        }),
      );

      const taskTotalDurationSecsPriorToday =
        await this.sessionMetrics.sumEndedTaskDurationSecsForUserTaskOnWorkDate(
          payload.userId,
          payload.taskId,
          workSession.date,
        );

      this.emit('time.task_timer_started', {
        taskId: payload.taskId,
        userId: payload.userId,
        orgId: payload.orgId ?? '',
        taskSessionId: taskSession.id,
      });
      return {
        ...taskSession,
        taskTotalDurationSecsPriorToday,
      };
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.warn(
        `START_TASK_TIMER failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'INTERNAL_ERROR',
        message:
          err instanceof Error ? err.message : 'Failed to start task timer',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER)
  async pauseTaskTimer(@Payload() payload: TaskTimerPayload) {
    const active = await this.taskSessionRepo.findOne({
      where: {
        userId: payload.userId,
        taskId: payload.taskId,
        status: 'active',
      },
    });
    if (!active) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active task session',
      });
    }
    const now = new Date();
    const segment = Math.floor(
      (now.getTime() - new Date(active.startedAt).getTime()) / 1000,
    );
    await this.taskSessionRepo.update(active.id, {
      status: 'paused',
      pausedAt: now,
      accumulatedSecs: (active.accumulatedSecs ?? 0) + Math.max(0, segment),
    });
    return this.taskSessionRepo.findOne({ where: { id: active.id } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.RESUME_TASK_TIMER)
  async resumeTaskTimer(@Payload() payload: TaskTimerPayload) {
    const paused = await this.taskSessionRepo.findOne({
      where: {
        userId: payload.userId,
        taskId: payload.taskId,
        status: 'paused',
      },
    });
    if (!paused) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No paused task session',
      });
    }
    await this.taskSessionRepo.update(paused.id, {
      status: 'active',
      pausedAt: null,
      startedAt: new Date(),
    });
    return this.taskSessionRepo.findOne({ where: { id: paused.id } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.STOP_TASK_TIMER)
  async stopTaskTimer(@Payload() payload: TaskTimerPayload) {
    const byTask = payload.taskId && payload.taskId.trim() !== '';
    const activeWhere = byTask
      ? {
          userId: payload.userId,
          taskId: payload.taskId,
          status: 'active' as SessionStatus,
        }
      : { userId: payload.userId, status: 'active' as SessionStatus };
    const pausedWhere = byTask
      ? {
          userId: payload.userId,
          taskId: payload.taskId,
          status: 'paused' as SessionStatus,
        }
      : { userId: payload.userId, status: 'paused' as SessionStatus };
    const active = await this.taskSessionRepo.findOne({ where: activeWhere });
    if (!active) {
      const paused = await this.taskSessionRepo.findOne({ where: pausedWhere });
      if (paused) {
        const now = new Date();
        const durationSecs = this.sessionMetrics.computeTaskSessionDuration(
          paused,
          now,
        );
        const updatePayload: {
          status: SessionStatus;
          endedAt: Date;
          durationSecs: number;
          notes?: string;
        } = {
          status: 'ended',
          endedAt: now,
          durationSecs,
        };
        if (payload.notes != null && payload.notes !== '')
          updatePayload.notes = payload.notes;
        await this.taskSessionRepo.update(paused.id, updatePayload);
        this.emit('time.task_session_ended', {
          taskId: paused.taskId,
          userId: payload.userId,
          orgId: payload.orgId,
          taskSessionId: paused.id,
          durationSecs,
        });
        await this.syncTimerWorklog({
          userId: payload.userId,
          orgId: payload.orgId,
          taskId: paused.taskId,
          durationSecs,
          endedAt: now,
        });
        const stoppedPaused = await this.taskSessionRepo.findOne({
          where: { id: paused.id },
        });
        return this.withTaskTotalDurationToday(payload, stoppedPaused);
      }
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active or paused task session',
      });
    }

    const now = new Date();
    const durationSecs = this.sessionMetrics.computeTaskSessionDuration(
      active,
      now,
    );
    const updatePayload: {
      status: SessionStatus;
      endedAt: Date;
      durationSecs: number;
      notes?: string;
    } = {
      status: 'ended',
      endedAt: now,
      durationSecs,
    };
    if (payload.notes != null && payload.notes !== '')
      updatePayload.notes = payload.notes;
    await this.taskSessionRepo.update(active.id, updatePayload);
    this.emit('time.task_session_ended', {
      taskId: active.taskId,
      userId: payload.userId,
      orgId: payload.orgId,
      taskSessionId: active.id,
      durationSecs,
    });
    await this.syncTimerWorklog({
      userId: payload.userId,
      orgId: payload.orgId,
      taskId: active.taskId,
      durationSecs,
      endedAt: now,
    });
    const stoppedActive = await this.taskSessionRepo.findOne({
      where: { id: active.id },
    });
    return this.withTaskTotalDurationToday(payload, stoppedActive);
  }

  @MessagePattern(NATS_PATTERNS.TIME.VALIDATE_SESSION)
  async validateSession(@Payload() payload: ValidatePayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: Not('completed') },
      order: { checkedInAt: 'DESC' },
    });
    return {
      active: !!session,
      sessionId: session?.id ?? null,
      userId: payload.userId,
      orgId: payload.orgId,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.CORRECT_SESSION)
  async correctSession(@Payload() payload: CorrectPayload) {
    if (payload.role !== 'manager' && payload.role !== 'admin') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers can correct session times',
      });
    }
    const session = await this.sessionRepo.findOne({
      where: { id: payload.workSessionId },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Work session not found',
      });
    }

    const updates: Partial<WorkSession> = {};
    if (payload.checkedInAt != null)
      updates.checkedInAt = new Date(payload.checkedInAt);
    if (payload.checkedOutAt != null)
      updates.checkedOutAt = new Date(payload.checkedOutAt);
    if (Object.keys(updates).length > 0) {
      await this.sessionRepo.update(payload.workSessionId, updates);
    }
    const updated = await this.sessionRepo.findOne({
      where: { id: payload.workSessionId },
    });
    if (updated?.checkedOutAt && updated.checkedInAt) {
      const totalSecs = Math.floor(
        (new Date(updated.checkedOutAt).getTime() -
          new Date(updated.checkedInAt).getTime()) /
          1000,
      );
      const breakSecs = await this.sessionMetrics.sumBreakDuration(
        payload.workSessionId,
      );
      const pct =
        updated.activeSecs != null &&
        updated.idleSecs != null &&
        updated.activeSecs + updated.idleSecs > 0
          ? this.sessionMetrics.computeProductivityPct(
              updated.activeSecs,
              updated.idleSecs,
            )
          : null;
      await this.sessionRepo.update(payload.workSessionId, {
        totalSecs,
        productivityPct: pct != null ? String(pct) : null,
      });
    }

    this.emit('time.session_corrected', {
      workSessionId: payload.workSessionId,
      userId: payload.userId,
      orgId: payload.orgId,
      reason: payload.reason,
    });
    return this.sessionRepo.findOne({ where: { id: payload.workSessionId } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_TIMELINE)
  async getTimeline(@Payload() payload: GetTimelinePayload) {
    let session: WorkSession | null = null;
    const wid = payload.workSessionId?.trim();
    const d = payload.date?.trim();
    const tz = payload.timezone?.trim() || 'UTC';
    const now = new Date();
    if (wid) {
      session = await this.sessionRepo.findOne({
        where: { id: wid },
        relations: ['breaks'],
      });
    } else if (d) {
      const orgId = payload.orgId ?? '';
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      const qb = this.sessionRepo
        .createQueryBuilder('s')
        .leftJoinAndSelect('s.breaks', 'breaks')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.checkedInAt < :dayEndExcl', { dayEndExcl: endExclusiveUtc })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :dayStart', {
          dayStart: startUtc,
          now,
        })
        .orderBy('s.checkedInAt', 'DESC');
      if (orgId) {
        qb.andWhere('s.organizationId = :orgId', { orgId });
      } else {
        qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
          empty: '',
        });
      }
      session = await qb.getOne();
    }
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message:
          'Work session not found. Pass workSessionId or date (YYYY-MM-DD).',
      });
    }
    if (session.userId !== payload.userId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }

    let taskSessions;
    if (d) {
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      taskSessions = await this.taskSessionRepo
        .createQueryBuilder('ts')
        .where('ts.user_id = :userId', { userId: session.userId })
        .andWhere('ts.started_at < :taskDayEnd', { taskDayEnd: endExclusiveUtc })
        .andWhere('COALESCE(ts.ended_at, :now) > :taskDayStart', {
          taskDayStart: startUtc,
          now,
        })
        .getMany();
    } else {
      const sessionEnd = session.checkedOutAt ?? now;
      taskSessions = await this.taskSessionRepo
        .createQueryBuilder('ts')
        .where('ts.user_id = :userId', { userId: session.userId })
        .andWhere('ts.started_at < :sessionEnd', { sessionEnd })
        .andWhere('COALESCE(ts.ended_at, :now) > :sessionStart', {
          sessionStart: session.checkedInAt,
          now,
        })
        .getMany();
    }

    const items: Array<{
      type: string;
      start: Date;
      end?: Date;
      data: unknown;
    }> = [];
    items.push({
      type: 'work_session',
      start: session.checkedInAt,
      end: session.checkedOutAt ?? undefined,
      data: session,
    });
    for (const b of session.breaks ?? []) {
      items.push({
        type: 'break',
        start: b.startedAt,
        end: b.endedAt ?? undefined,
        data: b,
      });
    }
    for (const ts of taskSessions) {
      items.push({
        type: 'task_session',
        start: ts.startedAt,
        end: ts.endedAt ?? undefined,
        data: ts,
      });
    }
    items.sort(
      (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
    );
    return { workSession: session, items };
  }

  /** Open work session (checked in, not checked out). No org filter — used by manager dashboard; matches portal check-in even when `organization_id` is empty. */
  @MessagePattern(NATS_PATTERNS.TIME.GET_ACTIVE_WORK_SESSION_TODAY)
  async getActiveWorkSessionToday(
    @Payload() payload: { userId: string; date?: string; timezone?: string },
  ) {
    const now = new Date();
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId })
      .andWhere('s.status IN (:...st)', { st: ['active', 'on_break'] })
      .andWhere('s.checkedOutAt IS NULL')
      .orderBy('s.checkedInAt', 'DESC')
      .take(1);
    const d = payload.date?.trim();
    if (d) {
      const tz = payload.timezone?.trim() || 'UTC';
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      qb.andWhere('s.checkedInAt < :dayEndExcl', { dayEndExcl: endExclusiveUtc })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :dayStart', {
          dayStart: startUtc,
          now,
        });
    }
    const session = await qb.getOne();
    return session
      ? {
          id: session.id,
          userId: session.userId,
          organizationId: session.organizationId,
          status: session.status,
          checkedInAt: session.checkedInAt,
          date: session.date,
        }
      : null;
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_ACTIVE_CHECKINS)
  async getActiveCheckins(
    @Payload() payload: { orgId: string; userId?: string; authRole?: string },
  ) {
    if (!this.canOverridePolicy(payload.authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers/admins can list active check-ins',
      });
    }
    const sessions = await this.sessionRepo.find({
      where: {
        organizationId: payload.orgId,
        status: In(['active', 'on_break']),
        checkedOutAt: IsNull(),
      },
      order: { checkedInAt: 'DESC' },
    });
    return sessions.map((session) => ({
      workSessionId: session.id,
      userId: session.userId,
      organizationId: session.organizationId,
      status: session.status,
      checkedInAt: session.checkedInAt,
      shiftId: session.shiftId,
      shiftName: session.shiftName,
      checkInLat:
        session.checkInLat != null ? Number.parseFloat(session.checkInLat) : null,
      checkInLng:
        session.checkInLng != null ? Number.parseFloat(session.checkInLng) : null,
      locationValidationStatus: session.locationValidationStatus,
    }));
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_SESSIONS)
  async getSessions(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      from?: string;
      to?: string;
      timezone?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const orgId = payload.orgId ?? '';
    const tz = payload.timezone?.trim() || 'UTC';
    const now = new Date();
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId });
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    if (payload.from?.trim() && payload.to?.trim()) {
      const { startUtc: fromStart } = this.timezoneService.dayBounds(
        payload.from.trim(),
        tz,
      );
      const { endExclusiveUtc: toEndExcl } = this.timezoneService.dayBounds(
        payload.to.trim(),
        tz,
      );
      qb.andWhere('s.checkedInAt < :rangeEndExcl', { rangeEndExcl: toEndExcl })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :rangeStart', {
          rangeStart: fromStart,
          now,
        });
    } else if (payload.from?.trim()) {
      const { startUtc: fromStart } = this.timezoneService.dayBounds(
        payload.from.trim(),
        tz,
      );
      qb.andWhere('COALESCE(s.checkedOutAt, :now) > :rangeStart', {
        rangeStart: fromStart,
        now,
      });
    } else if (payload.to?.trim()) {
      const { endExclusiveUtc: toEndExcl } = this.timezoneService.dayBounds(
        payload.to.trim(),
        tz,
      );
      qb.andWhere('s.checkedInAt < :rangeEndExcl', { rangeEndExcl: toEndExcl });
    }
    qb.orderBy('s.date', 'DESC').addOrderBy('s.checkedInAt', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    let limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    if (payload.from && payload.to && limit < 20) {
      limit = Math.max(limit, 20);
    }
    qb.skip((page - 1) * limit).take(limit);
    const [sessions, total] = await qb
      .leftJoinAndSelect('s.breaks', 'breaks')
      .getManyAndCount();
    await this.enrichSessionsWithActivityMetrics(sessions);
    return { data: sessions, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.TIME.SUMMARY_TODAY)
  async summaryToday(
    @Payload() payload: { userId: string; orgId?: string; timezone?: string },
  ) {
    const tz = payload.timezone?.trim() || 'UTC';
    const today = this.timezoneService.todayInTz(tz);
    const summary = await this.buildComplianceSummary(
      payload.userId,
      payload.orgId ?? '',
      today,
      tz,
    );
    return this.mapComplianceSummaryRow(summary);
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_ACTIVE_SESSIONS_BULK)
  async getActiveSessionsBulk(
    @Payload()
    payload: {
      orgId?: string;
      userIds?: string[];
      timezone?: string;
      date?: string;
    },
  ) {
    const userIds = [...new Set((payload.userIds ?? []).filter(Boolean))];
    const sessions: Record<
      string,
      {
        id: string;
        userId: string;
        organizationId: string;
        status: string;
        checkedInAt: Date;
        date: string;
      } | null
    > = {};
    for (const id of userIds) sessions[id] = null;
    if (userIds.length === 0) return { sessions };

    const now = new Date();
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId IN (:...userIds)', { userIds })
      .andWhere('s.status IN (:...st)', { st: ['active', 'on_break'] })
      .andWhere('s.checkedOutAt IS NULL')
      .orderBy('s.checkedInAt', 'DESC');
    if (payload.orgId?.trim()) {
      qb.andWhere('s.organizationId = :orgId', { orgId: payload.orgId.trim() });
    }
    const d = payload.date?.trim();
    if (d) {
      const tz = payload.timezone?.trim() || 'UTC';
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      qb.andWhere('s.checkedInAt < :dayEndExcl', { dayEndExcl: endExclusiveUtc })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :dayStart', {
          dayStart: startUtc,
          now,
        });
    }
    const rows = await qb.getMany();
    for (const session of rows) {
      if (sessions[session.userId] != null) continue;
      sessions[session.userId] = {
        id: session.id,
        userId: session.userId,
        organizationId: session.organizationId,
        status: session.status,
        checkedInAt: session.checkedInAt,
        date: session.date,
      };
    }
    return { sessions };
  }

  @MessagePattern(NATS_PATTERNS.TIME.SUMMARY_TODAY_BULK)
  async summaryTodayBulk(
    @Payload() payload: { orgId: string; userIds?: string[]; timezone?: string },
  ) {
    const tz = payload.timezone?.trim() || 'UTC';
    const today = this.timezoneService.todayInTz(tz);
    const userIds = [...new Set((payload.userIds ?? []).filter(Boolean))];
    const summaries: Record<
      string,
      ReturnType<typeof this.mapComplianceSummaryRow>
    > = {};
    await Promise.all(
      userIds.map(async (userId) => {
        const summary = await this.buildComplianceSummary(
          userId,
          payload.orgId,
          today,
          tz,
        );
        summaries[userId] = this.mapComplianceSummaryRow(summary);
      }),
    );
    return { summaries };
  }

  /**
   * Rollup for one calendar day (`date` = YYYY-MM-DD) in the user's timezone:
   * work sessions whose `date` column equals that day. Used for employee dashboard 7-day chart.
   */
  @MessagePattern(NATS_PATTERNS.TIME.SUMMARY_FOR_DATE)
  async summaryForDate(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      timezone?: string;
      date: string;
    },
  ) {
    const day = payload.date?.trim();
    if (!day) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'date is required (YYYY-MM-DD).',
      });
    }
    const summary = await this.buildComplianceSummary(
      payload.userId,
      payload.orgId ?? '',
      day,
      payload.timezone?.trim() || 'UTC',
    );
    return {
      date: day,
      totalHours: Math.round((summary.totalSecs / 3600) * 100) / 100,
      totalSecs: summary.totalSecs,
      activeHours: Math.round((summary.activeSecs / 3600) * 100) / 100,
      activeSecs: summary.activeSecs,
      idleHours: Math.round((summary.idleSecs / 3600) * 100) / 100,
      idleSecs: summary.idleSecs,
      productivityPct: summary.productivityPct,
      policyAdjustedProductivityPct: summary.policyAdjustedProductivityPct,
      sessionCount: summary.sessionCount,
      completedSessionCount: summary.completedSessionCount,
      attendanceStatus: summary.attendanceStatus,
      expectedShiftSecs: summary.expectedShiftSecs,
      effectiveWorkSecs: summary.effectiveWorkSecs,
      effectiveActiveSecs: summary.effectiveActiveSecs,
      effectiveIdleSecs: summary.effectiveIdleSecs,
      overtimeSecs: summary.overtimeSecs,
      netOvertimeSecs: summary.netOvertimeSecs,
      isLate: summary.isLate,
      leftEarly: summary.leftEarly,
      shift: summary.shift,
      leave: summary.leave,
      holiday: summary.holiday,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_BREAKS)
  async getBreaks(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      date?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const orgId = payload.orgId ?? '';
    const qb = this.breakRepo
      .createQueryBuilder('b')
      .innerJoinAndSelect('b.workSession', 's')
      .where('s.userId = :userId', { userId: payload.userId });
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    if (payload.date) qb.andWhere('s.date = :date', { date: payload.date });
    if (payload.startDate)
      qb.andWhere('s.date >= :startDate', { startDate: payload.startDate });
    if (payload.endDate)
      qb.andWhere('s.date <= :endDate', { endDate: payload.endDate });
    qb.orderBy('b.startedAt', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 50));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    const breaks = data.map((b) => ({
      id: b.id,
      workSessionId: b.workSessionId,
      breakType: b.breakType,
      startedAt: b.startedAt,
      endedAt: b.endedAt,
      durationSecs: b.durationSecs,
      date: b.workSession.date,
    }));
    return { data: breaks, total, page, limit };
  }

  @EventPattern('agent.stopped')
  async onAgentStopped(
    @Payload() payload: { userId?: string; orgId?: string },
  ) {
    const userId = payload?.userId?.trim();
    const orgId = payload?.orgId?.trim();
    if (!userId || !orgId) return;
    const policy = await this.getOrgAgentPolicy(orgId, userId);
    if (!policy.autoCheckoutOnAgentStop) return;

    const session = await this.sessionRepo.findOne({
      where: {
        userId,
        organizationId: orgId,
        status: In(['active', 'on_break']),
        checkedOutAt: IsNull(),
      },
      order: { checkedInAt: 'DESC' },
    });
    if (!session) return;

    const timezoneMap = await this.getOrgTimezoneMap([orgId]);
    const timezone = timezoneMap.get(orgId) ?? 'UTC';
    const checkedOutAt = this.enforceSameDayCheckout(
      session,
      new Date(),
      timezone,
    );
    try {
      await this.finalizeSessionCheckout(session, checkedOutAt, {
        autoCheckout: true,
        orgId,
      });
    } catch (err) {
      this.logger.warn(
        `Auto-checkout on agent stop failed for ${session.id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  @EventPattern('task.completed')
  async onTaskCompleted(payload: { taskId: string }) {
    await this.taskSessionRepo.update(
      { taskId: payload.taskId, status: 'active' as SessionStatus },
      { status: 'ended', endedAt: new Date() },
    );
    const paused = await this.taskSessionRepo.find({
      where: { taskId: payload.taskId, status: 'paused' },
    });
    for (const p of paused) {
      const durationSecs = this.sessionMetrics.computeTaskSessionDuration(p);
      await this.taskSessionRepo.update(p.id, {
        status: 'ended',
        endedAt: new Date(),
        durationSecs,
      });
    }
  }

  @EventPattern('task.cancelled')
  async onTaskCancelled(payload: { taskId: string }) {
    await this.taskSessionRepo.update(
      { taskId: payload.taskId, status: 'active' as SessionStatus },
      { status: 'ended', endedAt: new Date() },
    );
    const paused = await this.taskSessionRepo.find({
      where: { taskId: payload.taskId, status: 'paused' },
    });
    for (const p of paused) {
      const durationSecs = this.sessionMetrics.computeTaskSessionDuration(p);
      await this.taskSessionRepo.update(p.id, {
        status: 'ended',
        endedAt: new Date(),
        durationSecs,
      });
    }
  }

  /**
   * Close open/paused task timers (checkout + task archive).
   * Prefer ending with duration + worklog sync when orgId is present.
   */
  @EventPattern('time.close_open_sessions')
  async onCloseOpenSessions(
    @Payload()
    payload: {
      taskId?: string;
      userId?: string;
      orgId?: string;
    },
  ) {
    if (!payload?.taskId && !payload?.userId) return;
    const where: {
      taskId?: string;
      userId?: string;
      status: SessionStatus;
    }[] = [];
    const base: { taskId?: string; userId?: string } = {};
    if (payload.taskId) base.taskId = payload.taskId;
    if (payload.userId) base.userId = payload.userId;
    where.push({ ...base, status: 'active' });
    where.push({ ...base, status: 'paused' });

    const sessions = await this.taskSessionRepo.find({ where });
    const now = new Date();
    for (const session of sessions) {
      const durationSecs = this.sessionMetrics.computeTaskSessionDuration(
        session,
        now,
      );
      await this.taskSessionRepo.update(session.id, {
        status: 'ended',
        endedAt: now,
        durationSecs,
      });
      this.emit('time.task_session_ended', {
        taskId: session.taskId,
        userId: session.userId,
        orgId: payload.orgId,
        taskSessionId: session.id,
        durationSecs,
      });
      if (payload.orgId) {
        await this.syncTimerWorklog({
          userId: session.userId,
          orgId: payload.orgId,
          taskId: session.taskId,
          durationSecs,
          endedAt: now,
        });
      }
    }
  }

  /** Calendar day key for summing ended stints (matches `work_sessions.date` when checked in today). */
  private async resolveWorkDateForUser(
    userId: string,
    fallbackFromTaskStartedAt: Date,
  ): Promise<string> {
    const today = this.timezoneService.todayInTz('UTC');
    const ws = await this.sessionRepo.findOne({
      where: { userId, date: today },
      order: { checkedInAt: 'DESC' },
    });
    if (ws?.date) return ws.date;
    return fallbackFromTaskStartedAt.toISOString().slice(0, 10);
  }

  private async withTaskTotalDurationToday(
    payload: TaskTimerPayload,
    row: TaskSession | null,
  ): Promise<TaskSession & { taskTotalDurationSecsToday: number }> {
    if (!row) {
      throw new RpcException({
        code: 'INTERNAL_ERROR',
        message: 'Task session row missing after stop',
      });
    }
    const workDate = await this.resolveWorkDateForUser(
      payload.userId,
      new Date(row.startedAt),
    );
    const taskTotalDurationSecsToday =
      await this.sessionMetrics.sumEndedTaskDurationSecsForUserTaskOnWorkDate(
        payload.userId,
        row.taskId,
        workDate,
      );
    return { ...row, taskTotalDurationSecsToday };
  }

  @MessagePattern(NATS_PATTERNS.TIME.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const [
      workSessions,
      shifts,
      shiftAssignments,
      leaveRequests,
      holidays,
      locationPolicies,
      workModePolicies,
      attendanceDisputes,
    ] = await Promise.all([
      this.sessionRepo.find({ where: { organizationId: orgId } }),
      this.shiftRepo.find({ where: { organizationId: orgId } }),
      this.shiftAssignmentRepo.find({ where: { organizationId: orgId } }),
      this.leaveRepo.find({ where: { organizationId: orgId } }),
      this.holidayRepo.find({ where: { organizationId: orgId } }),
      this.locationPolicyRepo.find({ where: { organizationId: orgId } }),
      this.workModePolicyRepo.find({ where: { organizationId: orgId } }),
      this.attendanceDisputeRepo.find({ where: { organizationId: orgId } }),
    ]);
    return {
      workSessions,
      shifts,
      shiftAssignments,
      leaveRequests,
      holidays,
      locationPolicies,
      workModePolicies,
      attendanceDisputes,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const sessions = await this.sessionRepo.find({
      where: { organizationId: orgId },
      select: ['id', 'userId'],
    });
    const sessionIds = sessions.map((s) => s.id);
    const userIds = [...new Set(sessions.map((s) => s.userId))];
    if (sessionIds.length > 0) {
      await this.breakRepo.delete({ workSessionId: In(sessionIds) });
    }
    if (userIds.length > 0) {
      await this.taskSessionRepo.delete({ userId: In(userIds) });
    }
    await this.reconciliationRepo.delete({ organizationId: orgId });
    await this.attendanceDisputeAuditRepo
      .createQueryBuilder()
      .delete()
      .where(
        'dispute_id IN (SELECT id FROM attendance_disputes WHERE organization_id = :orgId)',
        { orgId },
      )
      .execute();
    await this.attendanceDisputeRepo.delete({ organizationId: orgId });
    await this.sessionRepo.delete({ organizationId: orgId });
    await this.shiftAssignmentRepo.delete({ organizationId: orgId });
    await this.shiftRepo.delete({ organizationId: orgId });
    await this.leaveRepo.delete({ organizationId: orgId });
    await this.holidayRepo.delete({ organizationId: orgId });
    await this.locationPolicyRepo.delete({ organizationId: orgId });
    await this.workModePolicyRepo.delete({ organizationId: orgId });
    return { deleted: true, orgId, mode: 'hard_delete' };
  }
}
