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
} from './productivity-export.types';

export type {
  ProductivityExportBundle,
  ProductivityExportRowJson,
} from './productivity-export.types';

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

    this.assertExportScope({
      callerUserId,
      authRole,
      targetUserId,
      teamId,
    });

    let scopeMode: 'organization' | 'team' | 'employee' = 'organization';
    let scopeTeamId: string | null = null;
    let scopeEmployeeId: string | null = null;

    let userIdFilter: string | undefined;
    let userIdsIn: string[] | undefined;

    const tid = teamId?.trim();
    const eid = targetUserId?.trim();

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

    const jsonRows: ProductivityExportRowJson[] = rows.map((r) => {
      const meta = displayMap[r.userId];
      const displayName = meta?.displayName ?? r.userId;
      const email = meta?.email ?? null;
      return {
        reportDate: r.reportDate,
        userId: r.userId,
        displayName,
        email,
        attendanceStatus: r.attendanceStatus ?? null,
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
        scoreConfidence: r.scoreConfidence ?? null,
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
        notes: [
          'Scores combine active time, focus (productive app usage), task delivery, and idle penalty.',
          'Holidays, leave, and absent days may suppress scoring for fairness.',
        ],
      },
      rows: jsonRows,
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
    return Buffer.from(csv, 'utf-8');
  }

  bundleToPdf(bundle: ProductivityExportBundle): Buffer {
    return buildTaskioProductivityPdf(bundle);
  }
}
