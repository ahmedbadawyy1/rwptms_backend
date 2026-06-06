import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy, RpcException } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ProductivityReport } from '../entities/productivity-report.entity';
import { buildTaskioProductivityPdf } from './taskio-productivity-pdf';
import type {
  ProductivityExportBundle,
  ProductivityExportRowJson,
  ProductivityExportUserSummaryJson,
} from './productivity-export.types';

export type {
  ProductivityExportBundle,
  ProductivityExportRowJson,
  ProductivityExportUserSummaryJson,
} from './productivity-export.types';

function buildUserRangeSummaries(
  rows: ProductivityExportRowJson[],
): ProductivityExportUserSummaryJson[] {
  const byUser = new Map<string, ProductivityExportRowJson[]>();
  for (const r of rows) {
    const uid = r.userId;
    const list = byUser.get(uid) ?? [];
    list.push(r);
    byUser.set(uid, list);
  }
  const out: ProductivityExportUserSummaryJson[] = [];
  for (const [userId, list] of byUser) {
    list.sort((a, b) => a.reportDate.localeCompare(b.reportDate));
    const displayName = list[0]?.displayName ?? userId;
    const email = list[0]?.email ?? null;
    const dayCount = list.length;
    let sumComplianceAll = 0;
    const workdayCompliances: number[] = [];
    const productivityVals: number[] = [];
    let exemptDays = 0;
    let expectedWorkdays = 0;
    let absentDays = 0;
    let lateDays = 0;
    let sumTasks = 0;
    let sumActiveSecs = 0;
    let measuredWd = 0;
    let lowConfWd = 0;

    for (const r of list) {
      sumComplianceAll += r.attendanceCompliancePct;
      if (r.attendanceExempt) exemptDays += 1;

      const st = String(r.attendanceStatus ?? '').toLowerCase();
      if (!r.attendanceExempt) {
        if (st === 'present' || st === 'late' || st === 'absent') {
          expectedWorkdays += 1;
        }
        workdayCompliances.push(st === 'present' || st === 'late' ? 100 : 0);
        if (st === 'absent') absentDays += 1;
        if (st === 'late' || r.isLate) lateDays += 1;
      }

      if (r.productivityScoreValue != null) {
        productivityVals.push(r.productivityScoreValue);
      }
      sumTasks += Number(r.tasksCompleted ?? 0) || 0;
      sumActiveSecs += Number(r.activeSecs ?? 0) || 0;

      const activitySecs =
        Number(r.activeSecs ?? 0) +
        Number(r.idleSecs ?? 0) +
        Number(r.focusSecs ?? 0);
      if (!r.attendanceExempt && activitySecs > 0) {
        measuredWd += 1;
        if (String(r.scoreConfidence ?? '').toLowerCase() === 'low') {
          lowConfWd += 1;
        }
      }
    }

    const complianceAllDaysAvgPct =
      dayCount > 0
        ? Math.round((sumComplianceAll / dayCount) * 100) / 100
        : null;
    const workdayComplianceAvgPct =
      workdayCompliances.length > 0
        ? Math.round(
            (workdayCompliances.reduce((a, b) => a + b, 0) / workdayCompliances.length) * 100,
          ) / 100
        : null;
    const productivityAvgPct =
      productivityVals.length > 0
        ? Math.round(
            (productivityVals.reduce((a, b) => a + b, 0) / productivityVals.length) * 100,
          ) / 100
        : null;
    const avgActiveHoursPerDay =
      dayCount > 0
        ? Math.round((sumActiveSecs / dayCount / 3600) * 100) / 100
        : null;
    const lowConfidenceWorkdayPct =
      measuredWd > 0 ? Math.round((lowConfWd / measuredWd) * 10000) / 100 : null;

    out.push({
      userId,
      displayName,
      email,
      dayCount,
      expectedWorkdays,
      exemptDays,
      absentDays,
      lateDays,
      complianceAllDaysAvgPct,
      workdayComplianceAvgPct,
      productivityAvgPct,
      tasksCompletedSum: sumTasks,
      avgActiveHoursPerDay,
      lowConfidenceWorkdayPct,
    });
  }
  out.sort((a, b) =>
    (a.displayName || a.userId).localeCompare(b.displayName || b.userId, undefined, {
      sensitivity: 'base',
    }),
  );
  return out;
}

function csvEscape(value: string | number | null | undefined): string {
  const s =
    value === null || value === undefined ? '' : String(value).replace(/\r|\n/g, ' ');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function hoursFromSecs(s: number | null | undefined): string {
  if (s == null || !Number.isFinite(s)) return '';
  return (s / 3600).toFixed(2);
}

function canViewTeamOrOtherUser(authRole?: string): boolean {
  const r = (authRole ?? '').toLowerCase();
  return ['manager', 'org_admin', 'super_admin'].includes(r);
}

/** Non-managers must never receive org-wide export data when filters are omitted. */
export function resolveExportScopeFilters(params: {
  callerUserId: string;
  authRole?: string;
  targetUserId?: string;
  teamId?: string;
}): { targetUserId?: string; teamId?: string } {
  const elevated = canViewTeamOrOtherUser(params.authRole);
  if (!elevated) {
    return { targetUserId: params.callerUserId, teamId: undefined };
  }
  return {
    targetUserId: params.targetUserId?.trim() || undefined,
    teamId: params.teamId?.trim() || undefined,
  };
}

@Injectable()
export class ProductivityExportDataService {
  constructor(
    @InjectRepository(ProductivityReport)
    private readonly reportRepo: Repository<ProductivityReport>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  assertExportScope(params: {
    callerUserId: string;
    authRole?: string;
    targetUserId?: string;
    teamId?: string;
  }): void {
    const { callerUserId, authRole, targetUserId, teamId } = params;
    const t = targetUserId?.trim();
    if (teamId?.trim() && !canViewTeamOrOtherUser(authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers and org admins can filter exports by team.',
      });
    }
    if (t && t !== callerUserId && !canViewTeamOrOtherUser(authRole)) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'You can only view your own user in this export.',
      });
    }
  }

  async loadBundle(params: {
    callerUserId: string;
    orgId: string;
    startDate: string;
    endDate: string;
    authRole?: string;
    targetUserId?: string;
    teamId?: string;
  }): Promise<ProductivityExportBundle> {
    const {
      orgId,
      startDate,
      endDate,
      callerUserId,
      authRole,
      targetUserId,
      teamId,
    } = params;

    const scoped = resolveExportScopeFilters({
      callerUserId,
      authRole,
      targetUserId,
      teamId,
    });

    this.assertExportScope({
      callerUserId,
      authRole,
      targetUserId: scoped.targetUserId,
      teamId: scoped.teamId,
    });

    let scopeMode: 'organization' | 'team' | 'employee' = 'organization';
    let scopeTeamId: string | null = null;
    let scopeEmployeeId: string | null = null;

    let userIdFilter: string | undefined;
    let userIdsIn: string[] | undefined;

    const tid = scoped.teamId;
    const eid = scoped.targetUserId;

    if (tid) {
      scopeMode = 'team';
      scopeTeamId = tid;
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_USERS, {
            userId: callerUserId,
            orgId,
            teamId: tid,
            limit: 500,
            page: 1,
          })
          .pipe(timeout(20000), catchError(() => of({ data: [] }))),
      );
      const data = (res as { data?: { id: string }[] }).data ?? [];
      userIdsIn = data.map((u) => u.id);
      if (userIdsIn.length === 0) {
        return this.emptyBundle(orgId, startDate, endDate, {
          mode: scopeMode,
          teamId: scopeTeamId,
          employeeUserId: null,
        });
      }
    } else if (eid) {
      scopeMode = 'employee';
      scopeEmployeeId = eid;
      userIdFilter = eid;
    }

    const qb = this.reportRepo
      .createQueryBuilder('r')
      .where('r.organization_id = :orgId', { orgId })
      .andWhere('r.report_date BETWEEN :start AND :end', {
        start: startDate,
        end: endDate,
      })
      .orderBy('r.report_date', 'ASC')
      .addOrderBy('r.user_id', 'ASC');

    if (userIdFilter) {
      qb.andWhere('r.user_id = :uid', { uid: userIdFilter });
    } else if (userIdsIn?.length) {
      qb.andWhere('r.user_id IN (:...uids)', { uids: userIdsIn });
    }

    const rows = await qb.getMany();

    const memberIds = [...new Set(rows.map((r) => r.userId))];
    const displayMap =
      memberIds.length === 0
        ? ({} as Record<string, { displayName: string; email: string | null }>)
        : await firstValueFrom(
            this.userClient
              .send(NATS_PATTERNS.USER.RESOLVE_MEMBER_DISPLAY, {
                userId: callerUserId,
                orgId,
                memberIds,
              })
              .pipe(
                timeout(20000),
                catchError(() =>
                  of({} as Record<string, { displayName: string; email: string | null }>),
                ),
              ),
          );

    const scores = rows
      .map((r) =>
        parseFloat(
          String(
            r.policyAdjustedProductivityScore ??
              r.rawProductivityScore ??
              r.productivityPct ??
              '0',
          ),
        ),
      )
      .filter((n) => Number.isFinite(n) && n > 0);
    const avgScore =
      scores.length > 0
        ? Math.round(
            (scores.reduce((a, b) => a + b, 0) / scores.length) * 100,
          ) / 100
        : null;

    const attendanceBuckets = {
      present: 0,
      late: 0,
      absent: 0,
      leave: 0,
      holiday: 0,
      offDay: 0,
    };
    const attendanceComplianceValues: number[] = [];
    const workdayComplianceValues: number[] = [];
    const productivityValues: number[] = [];
    let lowConfidenceCount = 0;
    let measuredWorkdays = 0;
    let excludedExemptDays = 0;
    let noTelemetryWorkdays = 0;
    for (const r of rows) {
      const s = String(r.attendanceStatus ?? '').toLowerCase();
      if (s === 'late') attendanceBuckets.late += 1;
      else if (s === 'absent') attendanceBuckets.absent += 1;
      else if (s === 'leave') attendanceBuckets.leave += 1;
      else if (s === 'holiday') attendanceBuckets.holiday += 1;
      else if (s === 'off_day') attendanceBuckets.offDay += 1;
      else attendanceBuckets.present += 1;

      const exempt = ['leave', 'holiday', 'off_day'].includes(s);

      const compliance =
        s === 'present' || s === 'late' || exempt ? 100 : 0;
      attendanceComplianceValues.push(compliance);
      if (!exempt) {
        workdayComplianceValues.push(s === 'present' || s === 'late' ? 100 : 0);
      }

      const scoreNum = parseFloat(
        String(
          r.policyAdjustedProductivityScore ??
            r.rawProductivityScore ??
            r.productivityPct ??
            '',
        ),
      );
      const hasScore = Number.isFinite(scoreNum);
      if (!exempt && hasScore) productivityValues.push(scoreNum);
      if (exempt) excludedExemptDays += 1;

      const activitySecs =
        Number(r.activeSecs ?? 0) +
        Number(r.idleSecs ?? 0) +
        Number(r.focusSecs ?? 0);
      const hasTelemetry = activitySecs > 0;
      if (!exempt) {
        if (hasTelemetry) {
          measuredWorkdays += 1;
          if (String(r.scoreConfidence ?? '').toLowerCase() === 'low') {
            lowConfidenceCount += 1;
          }
        } else {
          noTelemetryWorkdays += 1;
        }
      }
    }

    const percentile = (arr: number[], p: number): number | null => {
      if (!arr.length) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      const idx = (sorted.length - 1) * p;
      const lo = Math.floor(idx);
      const hi = Math.ceil(idx);
      if (lo === hi) return Math.round(sorted[lo] * 100) / 100;
      const v = sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
      return Math.round(v * 100) / 100;
    };
    const complianceAvgPct =
      attendanceComplianceValues.length > 0
        ? Math.round(
            (attendanceComplianceValues.reduce((a, b) => a + b, 0) /
              attendanceComplianceValues.length) *
              100,
          ) / 100
        : null;
    const workdayComplianceAvgPct =
      workdayComplianceValues.length > 0
        ? Math.round(
            (workdayComplianceValues.reduce((a, b) => a + b, 0) /
              workdayComplianceValues.length) *
              100,
          ) / 100
        : null;
    const productivityAvg =
      productivityValues.length > 0
        ? Math.round(
            (productivityValues.reduce((a, b) => a + b, 0) /
              productivityValues.length) *
              100,
          ) / 100
        : null;
    const lowConfidenceRatePct =
      measuredWorkdays > 0
        ? Math.round((lowConfidenceCount / measuredWorkdays) * 10000) / 100
        : null;
    const expectedWorkdays =
      attendanceBuckets.present + attendanceBuckets.late + attendanceBuckets.absent;

    const jsonRows: ProductivityExportRowJson[] = rows.map((r) => {
      const meta = displayMap[r.userId];
      const displayName = meta?.displayName ?? r.userId;
      const email = meta?.email ?? null;
      const status = String(r.attendanceStatus ?? '').toLowerCase();
      const attendanceExempt = ['leave', 'holiday', 'off_day'].includes(status);
      const attendanceCompliancePct =
        status === 'present' || status === 'late' || attendanceExempt ? 100 : 0;
      const scoreNum = parseFloat(
        String(
          r.policyAdjustedProductivityScore ??
            r.rawProductivityScore ??
            r.productivityPct ??
            '',
        ),
      );
      const productivityScoreValue =
        attendanceExempt || status === 'absent' || !Number.isFinite(scoreNum)
          ? null
          : Math.round(scoreNum * 100) / 100;
      const activitySecs =
        Number(r.activeSecs ?? 0) +
        Number(r.idleSecs ?? 0) +
        Number(r.focusSecs ?? 0);
      const hasTelemetry = activitySecs > 0;
      const rawConfidence = String(r.scoreConfidence ?? '').toLowerCase();
      const effectiveConfidence =
        attendanceExempt || !hasTelemetry || !rawConfidence
          ? 'n/a'
          : rawConfidence;
      return {
        reportDate: r.reportDate,
        userId: r.userId,
        displayName,
        email,
        attendanceStatus: r.attendanceStatus ?? null,
        attendanceCompliancePct,
        attendanceExempt,
        productivityScoreValue,
        productivityScoreLabel:
          productivityScoreValue == null ? 'N/A' : String(productivityScoreValue),
        policyAdjustedProductivityScore: r.policyAdjustedProductivityScore ?? null,
        rawProductivityScore: r.rawProductivityScore ?? null,
        productivityPct: r.productivityPct ?? null,
        tasksCompleted: r.tasksCompleted ?? null,
        tasksStarted: r.tasksStarted ?? null,
        tasksOverdue: r.tasksOverdue ?? null,
        totalWorkSecs: r.totalWorkSecs ?? null,
        totalWorkHours: hoursFromSecs(r.totalWorkSecs ?? 0),
        activeSecs: r.activeSecs ?? null,
        activeHours: hoursFromSecs(r.activeSecs ?? 0),
        idleSecs: r.idleSecs ?? null,
        idleHours: hoursFromSecs(r.idleSecs ?? 0),
        focusSecs: r.focusSecs ?? null,
        focusHours: hoursFromSecs(r.focusSecs ?? 0),
        netOvertimeSecs: r.netOvertimeSecs ?? null,
        netOvertimeHours: hoursFromSecs(r.netOvertimeSecs ?? 0),
        isLate: Boolean(r.isLate),
        isHoliday: Boolean(r.isHoliday),
        isOnLeave: Boolean(r.isOnLeave),
        efficiencyPct: r.efficiencyPct ?? null,
        productiveAppPct: r.productiveAppPct ?? null,
        topApp: r.topApp ?? null,
        storyPointsCompleted: r.storyPointsCompleted ?? null,
        scoreConfidence: effectiveConfidence,
        fairnessFlags: r.fairnessFlags ?? [],
        requiresHumanReview: Boolean(r.requiresHumanReview),
      };
    });

    return {
      brand: 'taskio',
      organizationId: orgId,
      period: { startDate, endDate },
      generatedAtUtc: new Date().toISOString(),
      scope: {
        mode: scopeMode,
        teamId: scopeTeamId,
        employeeUserId: scopeEmployeeId,
      },
      summary: {
        totalDailyRows: rows.length,
        uniqueEmployees: memberIds.length,
        averagePolicyScorePct: avgScore,
        attendanceSummary: {
          ...attendanceBuckets,
          totalDays: rows.length,
          expectedWorkdays,
          complianceAvgPct,
          workdayComplianceAvgPct,
        },
        productivitySummary: {
          avgScorePct: productivityAvg,
          p10: percentile(productivityValues, 0.1),
          p50: percentile(productivityValues, 0.5),
          p90: percentile(productivityValues, 0.9),
          lowConfidenceRatePct,
          excludedExemptDays,
          noTelemetryWorkdays,
        },
        notes: [
          'Compliance % counts off / leave / holiday as 100% (employee was not expected to work). The workday compliance excludes those days for a fair view.',
          'Productivity is shown as N/A on exempt days and on workdays with no captured telemetry; those days are excluded from the average and percentiles.',
          'Confidence is reported as n/a when there is no telemetry to evaluate.',
          'Per-user summary (last PDF page / CSV block): averages use the same rules as daily rows; productivity average excludes N/A days.',
        ],
      },
      rows: jsonRows,
      userSummaries: buildUserRangeSummaries(jsonRows),
    };
  }

  private emptyBundle(
    orgId: string,
    startDate: string,
    endDate: string,
    scope: ProductivityExportBundle['scope'],
  ): ProductivityExportBundle {
    return {
      brand: 'taskio',
      organizationId: orgId,
      period: { startDate, endDate },
      generatedAtUtc: new Date().toISOString(),
      scope,
      summary: {
        totalDailyRows: 0,
        uniqueEmployees: 0,
        averagePolicyScorePct: null,
        notes: [],
      },
      rows: [],
      userSummaries: [],
    };
  }

  bundleToCsv(bundle: ProductivityExportBundle): Buffer {
    const header =
      [
        'report_date',
        'user_id',
        'display_name',
        'email',
        'attendance_status',
        'policy_score_pct',
        'raw_score_pct',
        'productivity_pct',
        'tasks_completed',
        'tasks_started',
        'tasks_overdue',
        'work_hours',
        'active_hours',
        'idle_hours',
        'focus_hours',
        'net_overtime_hours',
        'is_late',
        'is_holiday',
        'is_on_leave',
        'efficiency_pct',
        'productive_app_pct',
        'top_app',
        'story_points_completed',
        'score_confidence',
        'fairness_flags',
        'requires_review',
      ].join(',') + '\n';
    const lines = bundle.rows.map((r) =>
      [
        csvEscape(r.reportDate),
        csvEscape(r.userId),
        csvEscape(r.displayName),
        csvEscape(r.email),
        csvEscape(r.attendanceStatus),
        csvEscape(r.policyAdjustedProductivityScore),
        csvEscape(r.rawProductivityScore),
        csvEscape(r.productivityPct),
        csvEscape(r.tasksCompleted),
        csvEscape(r.tasksStarted),
        csvEscape(r.tasksOverdue),
        csvEscape(r.totalWorkHours),
        csvEscape(r.activeHours),
        csvEscape(r.idleHours),
        csvEscape(r.focusHours),
        csvEscape(r.netOvertimeHours),
        csvEscape(r.isLate ? 'yes' : 'no'),
        csvEscape(r.isHoliday ? 'yes' : 'no'),
        csvEscape(r.isOnLeave ? 'yes' : 'no'),
        csvEscape(r.efficiencyPct),
        csvEscape(r.productiveAppPct),
        csvEscape(r.topApp),
        csvEscape(r.storyPointsCompleted),
        csvEscape(r.scoreConfidence),
        csvEscape(JSON.stringify(r.fairnessFlags ?? [])),
        csvEscape(r.requiresHumanReview ? 'yes' : 'no'),
      ].join(','),
    );
    const csv =
      '\uFEFF' +
      header +
      (lines.length
        ? lines.join('\n')
        : 'NO_DATA,Generate daily reports or wait for the nightly job,,,,,,,,,,,,,,,,,,,,,,,,');
    const userSummaries = bundle.userSummaries ?? [];
    if (userSummaries.length === 0) {
      return Buffer.from(csv, 'utf-8');
    }
    const sumHeader =
      [
        'user_id',
        'display_name',
        'email',
        'days_in_range',
        'expected_workdays',
        'exempt_days',
        'absent_days',
        'late_days',
        'compliance_all_days_avg_pct',
        'workday_compliance_avg_pct',
        'productivity_avg_pct',
        'tasks_completed_sum',
        'avg_active_hours_per_day',
        'low_confidence_workday_pct',
      ].join(',') + '\n';
    const sumLines = userSummaries.map((u) =>
      [
        csvEscape(u.userId),
        csvEscape(u.displayName),
        csvEscape(u.email),
        csvEscape(u.dayCount),
        csvEscape(u.expectedWorkdays),
        csvEscape(u.exemptDays),
        csvEscape(u.absentDays),
        csvEscape(u.lateDays),
        csvEscape(u.complianceAllDaysAvgPct),
        csvEscape(u.workdayComplianceAvgPct),
        csvEscape(u.productivityAvgPct),
        csvEscape(u.tasksCompletedSum),
        csvEscape(u.avgActiveHoursPerDay),
        csvEscape(u.lowConfidenceWorkdayPct),
      ].join(','),
    );
    return Buffer.from(
      csv + '\n\n# USER_RANGE_SUMMARY\n' + sumHeader + sumLines.join('\n') + '\n',
      'utf-8',
    );
  }

  async bundleToPdf(bundle: ProductivityExportBundle): Promise<Buffer> {
    return buildTaskioProductivityPdf(bundle);
  }
}
