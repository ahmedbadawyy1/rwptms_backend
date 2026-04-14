import { Controller, Inject } from '@nestjs/common';
import {
  MessagePattern,
  Payload,
  RpcException,
  EventPattern,
} from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Between, In } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import type Redis from 'ioredis';
import {
  NATS_PATTERNS,
  lastNDaysIsoDatesInTimezone,
  reportPeriodToIsoDateRange,
  todayIsoDateInTimezone,
} from '@rwptms/shared';
import {
  ProductivityReport,
  AppUsageSummary,
  KpiThreshold,
  KpiAlert,
  ReportExport,
} from './entities';
import { ReportGeneratorService } from './services/report-generator.service';
import { KpiEvaluatorService } from './services/kpi-evaluator.service';
import { ReportExportProcessor } from './services/report-export.processor';
import { ProjectReportsService } from './services/project-reports.service';
type ReportQuery = {
  userId: string;
  orgId: string;
  startDate?: string;
  endDate?: string;
  targetUserId?: string;
  teamId?: string;
  period?: string;
  page?: number;
  limit?: number;
  timezone?: string;
};

@Controller()
export class ReportSvcController {
  constructor(
    @InjectRepository(ProductivityReport)
    private readonly reportRepo: Repository<ProductivityReport>,
    @InjectRepository(AppUsageSummary)
    private readonly usageRepo: Repository<AppUsageSummary>,
    @InjectRepository(KpiThreshold)
    private readonly thresholdRepo: Repository<KpiThreshold>,
    @InjectRepository(KpiAlert)
    private readonly alertRepo: Repository<KpiAlert>,
    @InjectRepository(ReportExport)
    private readonly exportRepo: Repository<ReportExport>,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly kpiEvaluator: KpiEvaluatorService,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('REDIS') private readonly redis: Redis,
    private readonly exportProcessor: ReportExportProcessor,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    private readonly projectReports: ProjectReportsService,
  ) {}

  private async assertProjectView(payload: {
    userId: string;
    orgId: string;
    projectId: string;
    authRole?: string;
  }): Promise<void> {
    await firstValueFrom(
      this.projectClient.send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
        userId: payload.userId,
        orgId: payload.orgId,
        id: payload.projectId,
        authRole: payload.authRole,
      }),
    );
  }

  @EventPattern('report-export.job')
  async onReportExportJob(payload: {
    exportId: string;
    userId: string;
    orgId: string;
    format: string;
    parameters?: Record<string, unknown>;
  }) {
    await this.exportProcessor.handleExportJob(payload);
  }

  private parseDateRange(
    startDate?: string,
    endDate?: string,
  ): { start: string; end: string } {
    const today = new Date().toISOString().slice(0, 10);
    const start = startDate && startDate.trim() ? startDate.trim() : today;
    const end = endDate && endDate.trim() ? endDate.trim() : start;
    return { start, end };
  }

  /** Honors `period` (today | this_week | this_month | custom) + optional IANA `timezone`. */
  private resolveReportRange(payload: {
    startDate?: string;
    endDate?: string;
    period?: string;
    timezone?: string;
  }): { start: string; end: string } {
    const tz = payload.timezone?.trim() || 'UTC';
    const p = (payload.period ?? '').toLowerCase().trim();
    if (p && p !== 'custom') {
      const { startDate, endDate } = reportPeriodToIsoDateRange(
        p,
        tz,
        payload.startDate,
        payload.endDate,
      );
      return { start: startDate, end: endDate };
    }
    if (p === 'custom') {
      const { startDate, endDate } = reportPeriodToIsoDateRange(
        'custom',
        tz,
        payload.startDate,
        payload.endDate,
      );
      return { start: startDate, end: endDate };
    }
    return this.parseDateRange(payload.startDate, payload.endDate);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_MY_REPORT)
  async getMyReport(@Payload() payload: ReportQuery) {
    const userId = payload.userId;
    const orgId = payload.orgId;
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: { userId, organizationId: orgId, reportDate: Between(start, end) },
      order: { reportDate: 'DESC' },
    });
    const summaries = await this.usageRepo.find({
      where: { userId, reportDate: Between(start, end) },
      order: { reportDate: 'DESC', totalSecs: 'DESC' },
    });
    return { productivityReports: reports, appUsageSummaries: summaries };
  }

  /**
   * Manual trigger for testing / backfill: same logic as `ReportSvcCron.generateAllDailyReports`
   * for one user. Replaces existing aggregates for that calendar day (idempotent re-run).
   */
  @MessagePattern(NATS_PATTERNS.REPORT.GENERATE_DAILY_REPORT)
  async generateDailyReportManual(
    @Payload() payload: { userId: string; orgId: string; date?: string },
  ) {
    const userId = payload.userId;
    const orgId = payload.orgId;
    const date =
      payload.date?.trim() || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid date; use YYYY-MM-DD',
      });
    }
    await this.reportRepo.delete({
      userId,
      organizationId: orgId,
      reportDate: date,
    });
    await this.usageRepo.delete({ userId, reportDate: date });
    const report = await this.reportGenerator.generateDailyReport(
      userId,
      orgId,
      date,
    );
    await this.kpiEvaluator.evaluateKpiThresholds(userId, orgId, report);
    return {
      ok: true as const,
      reportDate: date,
      productivityReportId: report.id,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_USER_REPORT)
  async getUserReport(@Payload() payload: ReportQuery) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const orgId = payload.orgId;
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: {
        userId: targetUserId,
        organizationId: orgId,
        reportDate: Between(start, end),
      },
      order: { reportDate: 'DESC' },
    });
    const summaries = await this.usageRepo.find({
      where: { userId: targetUserId, reportDate: Between(start, end) },
      order: { reportDate: 'DESC', totalSecs: 'DESC' },
    });
    return { productivityReports: reports, appUsageSummaries: summaries };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_TASKS_PERFORMANCE)
  async getTasksPerformance(
    @Payload()
    payload: ReportQuery & { targetUserId?: string },
  ) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const { start, end } = this.resolveReportRange(payload);
    const rows = await firstValueFrom(
      this.taskClient
        .send(NATS_PATTERNS.TASK.GET_TASK_PERFORMANCE_FOR_PERIOD, {
          userId: targetUserId,
          orgId: payload.orgId,
          startDate: start,
          endDate: end,
        })
        .pipe(
          timeout(15000),
          catchError(() => of([])),
        ),
    );
    return Array.isArray(rows) ? rows : [];
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_TEAM_REPORT)
  async getTeamReport(@Payload() payload: ReportQuery) {
    const orgId = payload.orgId;
    const teamId = payload.teamId;
    const { start, end } = this.resolveReportRange(payload);
    const usersRes = await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USERS, {
          userId: payload.userId,
          orgId,
          teamId,
          limit: 500,
        })
        .pipe(
          timeout(10000),
          catchError(() => of({ data: [] as { id: string }[] })),
        ),
    );
    const users = (usersRes as { data?: { id: string }[] }).data ?? [];
    const userIds = users.map((u) => u.id);
    if (userIds.length === 0) {
      return { productivityReports: [], appUsageSummaries: [], breakdown: [] };
    }
    const reports = await this.reportRepo
      .createQueryBuilder('r')
      .where('r.organization_id = :orgId', { orgId })
      .andWhere('r.report_date BETWEEN :start AND :end', { start, end })
      .andWhere('r.user_id IN (:...userIds)', { userIds })
      .orderBy('r.report_date', 'DESC')
      .addOrderBy('r.user_id')
      .getMany();
    const summaries = await this.usageRepo
      .createQueryBuilder('u')
      .where('u.report_date BETWEEN :start AND :end', { start, end })
      .andWhere('u.user_id IN (:...userIds)', { userIds })
      .orderBy('u.total_secs', 'DESC')
      .getMany();
    const breakdown = userIds.map((uid) => ({
      userId: uid,
      reports: reports.filter((r) => r.userId === uid),
      summaries: summaries.filter((s) => s.userId === uid),
    }));
    return {
      productivityReports: reports,
      appUsageSummaries: summaries,
      breakdown,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_ORG_REPORT)
  async getOrgReport(@Payload() payload: ReportQuery) {
    const orgId = payload.orgId;
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: { organizationId: orgId, reportDate: Between(start, end) },
      order: { reportDate: 'DESC', userId: 'ASC' },
    });
    const userIds = [...new Set(reports.map((r) => r.userId))];
    const summaries =
      userIds.length === 0
        ? []
        : await this.usageRepo
            .createQueryBuilder('u')
            .where('u.report_date BETWEEN :start AND :end', { start, end })
            .andWhere('u.user_id IN (:...userIds)', { userIds })
            .getMany();
    const byDate = new Map<
      string,
      { totalWorkSecs: number; totalActive: number; tasksCompleted: number }
    >();
    for (const r of reports) {
      const cur = byDate.get(r.reportDate) ?? {
        totalWorkSecs: 0,
        totalActive: 0,
        tasksCompleted: 0,
      };
      cur.totalWorkSecs += r.totalWorkSecs;
      cur.totalActive += r.activeSecs;
      cur.tasksCompleted += r.tasksCompleted;
      byDate.set(r.reportDate, cur);
    }
    return {
      productivityReports: reports,
      appUsageSummaries: summaries,
      aggregates: Object.fromEntries(byDate),
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_APP_USAGE_BREAKDOWN)
  async getAppUsageBreakdown(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      targetUserId: string;
      startDate?: string;
      endDate?: string;
      period?: string;
      timezone?: string;
    },
  ) {
    const targetUserId = payload.targetUserId;
    const { start, end } = this.resolveReportRange(payload);
    const appUsage = (await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.GET_APP_USAGE, {
          userId: payload.userId,
          orgId: payload.orgId,
          targetUserId,
          startDate: `${start}T00:00:00.000Z`,
          endDate: `${end}T23:59:59.999Z`,
        })
        .pipe(
          timeout(10000),
          catchError(() => of([])),
        ),
    )) as { appName: string; totalSecs: number }[];
    const summaries = await this.usageRepo.find({
      where: { userId: targetUserId, reportDate: Between(start, end) },
      order: { totalSecs: 'DESC' },
    });
    const totalSecs = appUsage.reduce((s, u) => s + u.totalSecs, 0) || 1;
    const breakdown = appUsage.map((u) => ({
      appName: u.appName,
      totalSecs: u.totalSecs,
      pctOfDay: totalSecs > 0 ? (u.totalSecs / totalSecs) * 100 : 0,
      category:
        summaries.find((s) => s.appName === u.appName)?.appCategory ?? null,
    }));
    return { userId: targetUserId, startDate: start, endDate: end, breakdown };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_ACTIVITY_TIMELINE)
  async getActivityTimeline(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      targetUserId: string;
      date?: string;
    },
  ) {
    const targetUserId = payload.targetUserId;
    const date = payload.date ?? new Date().toISOString().slice(0, 10);
    const start = `${date}T00:00:00.000Z`;
    const end = `${date}T23:59:59.999Z`;
    const listRes = (await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.LIST_ACTIVITY, {
          userId: payload.userId,
          orgId: payload.orgId,
          targetUserId,
          startDate: start,
          endDate: end,
          limit: 500,
        })
        .pipe(
          timeout(10000),
          catchError(() => of({ data: [] })),
        ),
    )) as {
      data: Array<{
        startedAt?: string;
        appName?: string;
        durationSecs?: number;
        appCategory?: string;
      }>;
    };
    const activities = listRes.data ?? [];
    const byHour: Record<string, typeof activities> = {};
    for (const a of activities) {
      if (!a.startedAt) continue;
      const d = new Date(a.startedAt);
      const hour = d.getUTCHours().toString().padStart(2, '0');
      const key = `${date}T${hour}:00:00.000Z`;
      if (!byHour[key]) byHour[key] = [];
      byHour[key].push(a);
    }
    return {
      userId: targetUserId,
      date,
      byHour,
      activities,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_COMPARISON)
  async getComparison(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      userIds: string[];
      startDate?: string;
      endDate?: string;
      period?: string;
      timezone?: string;
    },
  ) {
    const userIds = Array.isArray(payload.userIds) ? payload.userIds : [];
    const { start, end } = this.resolveReportRange(payload);
    if (userIds.length === 0) {
      return { comparison: [] };
    }
    const reports = await this.reportRepo.find({
      where: {
        organizationId: payload.orgId,
        reportDate: Between(start, end),
        userId: In(userIds),
      },
      order: { userId: 'ASC', reportDate: 'DESC' },
    });
    const summaries = await this.usageRepo.find({
      where: { reportDate: Between(start, end), userId: In(userIds) },
      order: { userId: 'ASC', totalSecs: 'DESC' },
    });
    const comparison = userIds.map((uid) => ({
      userId: uid,
      productivityReports: reports.filter((r) => r.userId === uid),
      appUsageSummaries: summaries.filter((s) => s.userId === uid),
    }));
    return { startDate: start, endDate: end, comparison };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.MANAGER_DASHBOARD)
  async managerDashboard(@Payload() payload: ReportQuery) {
    const orgId = payload.orgId;
    const tz = payload.timezone?.trim() || 'UTC';
    const usersRes = await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USERS, {
          userId: payload.userId,
          orgId,
          page: 1,
          limit: 200,
        })
        .pipe(
          timeout(10000),
          catchError(() => of({ data: [] })),
        ),
    );
    const users =
      (
        usersRes as {
          data?: Array<{
            id: string;
            firstName?: string;
            lastName?: string;
            avatarUrl?: string | null;
          }>;
        }
      ).data ?? [];
    const today = new Date().toISOString().slice(0, 10);
    const result = await Promise.all(
      users.map(async (u) => {
        const [heartbeatRaw, activeSession, summaryToday, report] =
          await Promise.all([
            this.redis.get(`heartbeat:${u.id}`),
            firstValueFrom(
              this.timeClient
                .send(NATS_PATTERNS.TIME.GET_ACTIVE_WORK_SESSION_TODAY, {
                  userId: u.id,
                  timezone: tz,
                })
                .pipe(
                  timeout(5000),
                  catchError(() => of(null)),
                ),
            ),
            firstValueFrom(
              this.timeClient
                .send(NATS_PATTERNS.TIME.SUMMARY_TODAY, {
                  userId: u.id,
                  orgId,
                  timezone: tz,
                })
                .pipe(
                  timeout(8000),
                  catchError(() =>
                    of({
                      productivityPct: null as number | null,
                    }),
                  ),
                ),
            ),
            this.reportRepo.findOne({
              where: { userId: u.id, organizationId: orgId, reportDate: today },
            }),
          ]);

        let status = 'offline';
        let currentApp: string | null = null;
        let activeTabUrl: string | null = null;
        if (heartbeatRaw) {
          try {
            const h = JSON.parse(heartbeatRaw) as {
              status?: string;
              app?: string;
              activeTabUrl?: string | null;
            };
            status = h.status ?? 'active';
            currentApp = h.app ?? null;
            activeTabUrl =
              typeof h.activeTabUrl === 'string' && h.activeTabUrl.trim()
                ? h.activeTabUrl.trim()
                : null;
          } catch {
            status = 'active';
          }
        } else if (activeSession) {
          status =
            activeSession.status === 'on_break' ? 'on_break' : 'active';
        }

        const livePct =
          typeof summaryToday?.productivityPct === 'number'
            ? summaryToday.productivityPct
            : null;
        const reportPct =
          report?.productivityPct != null
            ? Number(report.productivityPct)
            : null;
        const productivityPctToday = livePct ?? reportPct ?? null;

        return {
          userId: u.id,
          name:
            [u.firstName, u.lastName].filter(Boolean).join(' ') || 'Unknown',
          avatar: u.avatarUrl ?? null,
          status,
          currentApp,
          activeTabUrl,
          productivityPctToday,
          tasksCompletedToday: report?.tasksCompleted ?? 0,
          checkinTime: activeSession?.checkedInAt ?? null,
        };
      }),
    );
    return { employees: result };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.EMPLOYEE_DASHBOARD)
  async employeeDashboard(@Payload() payload: ReportQuery) {
    const tz = payload.timezone?.trim() || 'UTC';
    const orgId = payload.orgId;
    const userId = payload.userId;
    const todayStr =
      todayIsoDateInTimezone(tz) ?? new Date().toISOString().slice(0, 10);
    const dates = lastNDaysIsoDatesInTimezone(tz, 7);

    const [summaryToday, tasksStats] = await Promise.all([
      firstValueFrom(
        this.timeClient
          .send(NATS_PATTERNS.TIME.SUMMARY_TODAY, {
            userId,
            orgId,
            timezone: tz,
          })
          .pipe(
            timeout(12000),
            catchError(() =>
              of({
                activeSecs: 0,
                idleSecs: 0,
                productivityPct: null as number | null,
              }),
            ),
          ),
      ),
      firstValueFrom(
        this.taskClient
          .send(NATS_PATTERNS.TASK.GET_STATS_FOR_USER, {
            userId,
            orgId,
            startDate: todayStr,
            endDate: todayStr,
          })
          .pipe(
            timeout(12000),
            catchError(() => of({ tasksCompleted: 0 })),
          ),
      ),
    ]);

    const dailySummaries = await Promise.all(
      dates.map((d) =>
        firstValueFrom(
          this.timeClient
            .send(NATS_PATTERNS.TIME.SUMMARY_FOR_DATE, {
              userId,
              orgId,
              timezone: tz,
              date: d,
            })
            .pipe(
              timeout(8000),
              catchError(() =>
                of({ productivityPct: null as number | null }),
              ),
            ),
        ),
      ),
    );

    const productivityPercentToday =
      typeof summaryToday.productivityPct === 'number'
        ? summaryToday.productivityPct
        : 0;

    const weeklyProductivity = dates.map((d, i) => {
      let p: number | null =
        typeof dailySummaries[i]?.productivityPct === 'number'
          ? dailySummaries[i].productivityPct
          : null;
      if (d === todayStr) {
        p =
          typeof summaryToday.productivityPct === 'number'
            ? summaryToday.productivityPct
            : p;
      }
      return {
        date: d,
        productivity: p ?? 0,
      };
    });

    return {
      activeSecondsToday: summaryToday.activeSecs ?? 0,
      idleSecondsToday: summaryToday.idleSecs ?? 0,
      productivityPercentToday,
      tasksDoneToday: tasksStats.tasksCompleted ?? 0,
      weeklyProductivity,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.QUEUE_EXPORT)
  async queueExport(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      reportType?: string;
      format?: string;
      startDate?: string;
      endDate?: string;
    },
  ) {
    const format =
      payload.format === 'pdf' || payload.format === 'csv'
        ? payload.format
        : 'pdf';
    const rec = await this.exportRepo.save(
      this.exportRepo.create({
        requestedBy: payload.userId,
        reportType: payload.reportType ?? 'productivity',
        format,
        parameters: {
          startDate: payload.startDate,
          endDate: payload.endDate,
          orgId: payload.orgId,
        },
        status: 'pending',
      }),
    );
    await this.eventClient.emit('report-export.job', {
      exportId: rec.id,
      userId: payload.userId,
      orgId: payload.orgId,
      format,
      parameters: rec.parameters,
    });
    return { exportId: rec.id };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_EXPORT_STATUS)
  async getExportStatus(
    @Payload() payload: { userId: string; orgId: string; exportId: string },
  ) {
    const rec = await this.exportRepo.findOne({
      where: { id: payload.exportId, requestedBy: payload.userId },
    });
    if (!rec)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Export not found',
      });
    const out: Record<string, unknown> = { ...rec };
    if (rec.status === 'ready' && rec.filePath) {
      out.downloadUrl = `/v1/reports/export/${rec.id}/download`;
    }
    return out;
  }

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_ALERTS)
  async listAlerts(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
    },
  ) {
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    const [data, total] = await this.alertRepo.findAndCount({
      where: { organizationId: payload.orgId },
      order: { triggeredAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    return {
      data,
      meta: { total, page, limit, totalPages: Math.ceil(total / limit) },
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.CREATE_THRESHOLD)
  async createThreshold(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      metricName: string;
      warningThreshold?: number;
      criticalThreshold?: number;
      alertManager?: boolean;
      alertEmployee?: boolean;
    },
  ) {
    const rec = await this.thresholdRepo.save(
      this.thresholdRepo.create({
        organizationId: payload.orgId,
        metricName: payload.metricName,
        warningThreshold:
          payload.warningThreshold != null
            ? String(payload.warningThreshold)
            : null,
        criticalThreshold:
          payload.criticalThreshold != null
            ? String(payload.criticalThreshold)
            : null,
        alertManager: payload.alertManager ?? true,
        alertEmployee: payload.alertEmployee ?? false,
        isActive: true,
      }),
    );
    return rec;
  }

  @MessagePattern(NATS_PATTERNS.REPORT.UPDATE_THRESHOLD)
  async updateThreshold(
    @Payload()
    payload: { userId: string; orgId: string; id: string } & Record<
      string,
      unknown
    >,
  ) {
    const existing = await this.thresholdRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!existing)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Threshold not found',
      });
    if (payload.metricName != null)
      existing.metricName = String(payload.metricName);
    if (payload.warningThreshold !== undefined)
      existing.warningThreshold =
        payload.warningThreshold != null
          ? String(payload.warningThreshold)
          : null;
    if (payload.criticalThreshold !== undefined)
      existing.criticalThreshold =
        payload.criticalThreshold != null
          ? String(payload.criticalThreshold)
          : null;
    if (payload.alertManager !== undefined)
      existing.alertManager = Boolean(payload.alertManager);
    if (payload.alertEmployee !== undefined)
      existing.alertEmployee = Boolean(payload.alertEmployee);
    if (payload.isActive !== undefined)
      existing.isActive = Boolean(payload.isActive);
    await this.thresholdRepo.save(existing);
    return existing;
  }

  @MessagePattern(NATS_PATTERNS.REPORT.DELETE_THRESHOLD)
  async deleteThreshold(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    const existing = await this.thresholdRepo.findOne({
      where: { id: payload.id, organizationId: payload.orgId },
    });
    if (!existing)
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Threshold not found',
      });
    await this.thresholdRepo.remove(existing);
    return { success: true };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_BURNDOWN)
  async projectBurndown(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      sprintId: string;
      metric?: 'points' | 'count';
      authRole?: string;
    },
  ) {
    const projectId = await this.projectReports.getSprintProjectId(
      payload.sprintId,
    );
    if (!projectId) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Sprint not found',
      });
    }
    await this.assertProjectView({ ...payload, projectId });
    const metric = payload.metric === 'points' ? 'points' : 'count';
    return this.projectReports.burndown(projectId, payload.sprintId, metric);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_VELOCITY)
  async projectVelocity(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      lastN?: number;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.velocity(payload.projectId, payload.lastN ?? 5);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_CFD)
  async projectCfd(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      daysBack?: number;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.cfd(payload.projectId, payload.daysBack ?? 30);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_CONTROL_CHART)
  async projectControlChart(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.controlChart(payload.projectId);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_WORKLOAD)
  async projectWorkload(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.workload(payload.projectId);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_LEAD_TIME)
  async projectLeadTime(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.leadTime(payload.projectId);
  }
}
