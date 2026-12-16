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
import { ConfigService } from '@nestjs/config';
import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  NATS_PATTERNS,
  lastNDaysIsoDatesInTimezone,
  reportPeriodToIsoDateRange,
  resolveS3Config,
  todayIsoDateInTimezone,
  assertNatsInternalCaller,
} from '@rwptms/shared';
import {
  ProductivityReport,
  ProductivityTarget,
  AppUsageSummary,
  KpiThreshold,
  KpiAlert,
  ReportExport,
  StandupSummary,
} from './entities';
import { ReportGeneratorService } from './services/report-generator.service';
import { KpiEvaluatorService } from './services/kpi-evaluator.service';
import { ReportExportProcessor } from './services/report-export.processor';
import { ProductivityExportDataService } from './services/productivity-export-data.service';
import { OrgDailyDigestService } from './services/org-daily-digest.service';
import { ProjectReportsService } from './services/project-reports.service';
import { TimeIntelligenceService } from './services/time-intelligence.service';
import {
  kpiMetricLabel,
  normalizeKpiMetricName,
} from './services/kpi-metric-names';
type ReportQuery = {
  userId: string;
  orgId: string;
  startDate?: string;
  endDate?: string;
  targetUserId?: string;
  teamId?: string;
  date?: string;
  /** JWT role for export scope checks */
  authRole?: string;
  period?: string;
  page?: number;
  limit?: number;
  timezone?: string;
};

@Controller()
export class ReportSvcController {
  private s3: S3Client | null = null;
  private s3Presign: S3Client | null = null;
  private s3Bucket = 'rwptms-reports';

  constructor(
    @InjectRepository(ProductivityReport)
    private readonly reportRepo: Repository<ProductivityReport>,
    @InjectRepository(AppUsageSummary)
    private readonly usageRepo: Repository<AppUsageSummary>,
    @InjectRepository(ProductivityTarget)
    private readonly targetRepo: Repository<ProductivityTarget>,
    @InjectRepository(KpiThreshold)
    private readonly thresholdRepo: Repository<KpiThreshold>,
    @InjectRepository(KpiAlert)
    private readonly alertRepo: Repository<KpiAlert>,
    @InjectRepository(ReportExport)
    private readonly exportRepo: Repository<ReportExport>,
    @InjectRepository(StandupSummary)
    private readonly standupSummaryRepo: Repository<StandupSummary>,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly kpiEvaluator: KpiEvaluatorService,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('REDIS') private readonly redis: Redis,
    private readonly exportProcessor: ReportExportProcessor,
    private readonly productivityExportData: ProductivityExportDataService,
    private readonly orgDailyDigest: OrgDailyDigestService,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    private readonly projectReports: ProjectReportsService,
    private readonly timeIntelligence: TimeIntelligenceService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    const resolved = resolveS3Config(this.config, 'rwptms-reports');
    this.s3Bucket = resolved.bucket;
    this.s3 = new S3Client(resolved.clientConfig);
    this.s3Presign = this.buildPresignClient(resolved);
  }

  private buildPresignClient(resolved: ReturnType<typeof resolveS3Config>): S3Client {
    const internal = new S3Client(resolved.clientConfig);
    const rawPublic = this.config.get<string>('S3_PUBLIC_URL')?.trim();
    if (!rawPublic) return internal;

    try {
      const u = new URL(rawPublic);
      // Presigned URLs must be reachable from the browser, so sign using a public HTTPS endpoint.
      const endpoint = `${u.protocol}//${u.host}`;
      return new S3Client({
        ...resolved.clientConfig,
        endpoint,
        // MinIO works best with path-style and matches our production proxying.
        forcePathStyle: true,
      });
    } catch {
      return internal;
    }
  }

  private canViewSensitiveDetails(authRole?: string): boolean {
    return ['org_admin', 'super_admin'].includes((authRole ?? '').toLowerCase());
  }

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

  private toBoundedPct(value: number | null | undefined): number | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.max(0, Math.min(100, Math.round(value * 100) / 100));
  }

  private buildRuleBasedStandup(input: {
    date: string;
    attendanceStatus: string | null;
    productivityScore: number | null;
    tasksCompleted: number;
    tasksStarted: number;
    tasksOverdue: number;
    actualHours: number;
  }): string {
    const attendance =
      input.attendanceStatus && input.attendanceStatus.trim().length > 0
        ? input.attendanceStatus
        : 'unknown';
    const productivityText =
      input.productivityScore != null
        ? `${input.productivityScore.toFixed(1)}%`
        : 'n/a';
    const blockers =
      input.tasksOverdue > 0
        ? `${input.tasksOverdue} overdue task(s) need attention`
        : 'No active blockers detected';

    return [
      `Standup summary for ${input.date}:`,
      '',
      `Yesterday`,
      `- Attendance: ${attendance}`,
      `- Completed tasks: ${input.tasksCompleted}`,
      `- Focus/productivity score: ${productivityText}`,
      `- Logged effort: ${input.actualHours.toFixed(2)}h`,
      '',
      `Today`,
      `- Planned task starts: ${Math.max(0, input.tasksStarted)}`,
      `- Targeted completions: ${Math.max(input.tasksCompleted, 1)}`,
      '',
      `Blockers`,
      `- ${blockers}`,
    ].join('\n');
  }

  private async generateStandupWithLlm(
    prompt: string,
  ): Promise<{ summary: string; model: string } | null> {
    const apiKey = this.config.get<string>('OPENAI_API_KEY')?.trim();
    if (!apiKey) return null;

    const model = this.config.get<string>('OPENAI_STANDUP_MODEL')?.trim() || 'gpt-4o-mini';
    const ac = new AbortController();
    const timeoutHandle = setTimeout(() => ac.abort(), 12_000);
    try {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                'Generate concise engineering standup summaries. Keep exactly sections: Yesterday, Today, Blockers.',
            },
            { role: 'user', content: prompt },
          ],
        }),
        signal: ac.signal,
      });
      if (!response.ok) return null;
      const data = (await response.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const summary = data.choices?.[0]?.message?.content?.trim();
      if (!summary) return null;
      return { summary, model };
    } catch {
      return null;
    } finally {
      clearTimeout(timeoutHandle);
    }
  }

  private toComplianceRow(report: ProductivityReport) {
    return {
      reportDate: report.reportDate,
      attendanceStatus: report.attendanceStatus,
      isLate: report.isLate,
      leftEarly: report.leftEarly,
      expectedShiftSecs: report.expectedShiftSecs,
      totalWorkSecs: report.totalWorkSecs,
      effectiveWorkSecs: report.effectiveWorkSecs,
      overtimeSecs: report.overtimeSecs,
      netOvertimeSecs: report.netOvertimeSecs,
      productivityScore: report.policyAdjustedProductivityScore,
      isHoliday: report.isHoliday,
      isOnLeave: report.isOnLeave,
    };
  }

  private async resolveTargetForUserDate(
    orgId: string,
    userId: string,
    teamIds: string[],
    reportDate: string,
  ): Promise<ProductivityTarget | null> {
    const targets = await this.targetRepo.find({
      where: { organizationId: orgId, isActive: true },
      order: { updatedAt: 'DESC', createdAt: 'DESC' },
    });
    const filtered = targets.filter((target) => {
      if (target.userId && target.userId !== userId) return false;
      if (target.teamId && !teamIds.includes(target.teamId)) return false;
      if (target.effectiveFrom && target.effectiveFrom > reportDate) return false;
      if (target.effectiveTo && target.effectiveTo < reportDate) return false;
      return true;
    });
    filtered.sort((a, b) => {
      const rank = (t: ProductivityTarget) => {
        if (t.userId) return 3;
        if (t.teamId) return 2;
        return 1;
      };
      const r = rank(b) - rank(a);
      if (r !== 0) return r;
      return b.updatedAt.getTime() - a.updatedAt.getTime();
    });
    return filtered[0] ?? null;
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

  /** Same as nightly cron per user-day; idempotent (deletes then regenerates). */
  private async regenerateDailyReportForUser(
    userId: string,
    orgId: string,
    date: string,
  ): Promise<{ productivityReportId: string }> {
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
    return { productivityReportId: report.id };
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
    const { productivityReportId } = await this.regenerateDailyReportForUser(
      userId,
      orgId,
      date,
    );
    return {
      ok: true as const,
      reportDate: date,
      productivityReportId,
    };
  }

  /**
   * Replay `generateAllDailyReports` for past calendar day(s). Use when `productivity_reports`
   * was empty (cron misconfig, new env). Chunk long history into multiple calls (max 14 days).
   */
  @MessagePattern(NATS_PATTERNS.REPORT.BACKFILL_DAILY_REPORTS)
  async backfillDailyReports(
    @Payload()
    payload: {
      date?: string;
      startDate?: string;
      endDate?: string;
      orgId?: string;
    },
  ) {
    const maxSpanDays = 14;
    let dates: string[] = [];
    const d = payload.date?.trim();
    if (d) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid date; use YYYY-MM-DD',
        });
      }
      dates = [d];
    } else {
      const start = payload.startDate?.trim();
      const end = payload.endDate?.trim();
      if (!start || !end) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Provide either date=YYYY-MM-DD or startDate and endDate',
        });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'startDate and endDate must be YYYY-MM-DD',
        });
      }
      const startMs = Date.parse(`${start}T00:00:00.000Z`);
      const endMs = Date.parse(`${end}T00:00:00.000Z`);
      if (Number.isNaN(startMs) || Number.isNaN(endMs) || startMs > endMs) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Invalid date range',
        });
      }
      const spanDays =
        Math.floor((endMs - startMs) / 86400000) + 1;
      if (spanDays > maxSpanDays) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: `Date range exceeds ${maxSpanDays} days; split into multiple requests`,
        });
      }
      for (let t = startMs; t <= endMs; t += 86400000) {
        dates.push(new Date(t).toISOString().slice(0, 10));
      }
    }

    let orgs: { id: string }[] = [];
    const orgId = payload.orgId?.trim();
    if (orgId) {
      orgs = [{ id: orgId }];
    } else {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_ORGS, { page: 1, limit: 500 })
          .pipe(
            timeout(8000),
            catchError(() => of({ data: [] as { id: string }[] })),
          ),
      );
      orgs = (res as { data?: { id: string }[] }).data ?? [];
    }

    let succeeded = 0;
    let failed = 0;
    for (const dateStr of dates) {
      for (const org of orgs) {
        let userIds: string[] = [];
        try {
          const idRes = await firstValueFrom(
            this.userClient
              .send(NATS_PATTERNS.USER.LIST_ORG_MEMBER_IDS, { orgId: org.id })
              .pipe(
                timeout(8000),
                catchError(() => of({ userIds: [] as string[] })),
              ),
          );
          userIds = (idRes as { userIds?: string[] }).userIds ?? [];
        } catch {
          continue;
        }
        for (const uid of userIds) {
          try {
            await this.regenerateDailyReportForUser(uid, org.id, dateStr);
            succeeded += 1;
          } catch {
            failed += 1;
          }
        }
      }
    }

    return {
      ok: true as const,
      dates,
      orgCount: orgs.length,
      succeeded,
      failed,
    };
  }

  /**
   * Re-fire the per-org manager daily-digest email for one date. The pipeline
   * is identical to the 23:50 UTC nightly cron (build bundle → render PDF →
   * emit `report.org_daily_digest_ready` for notif-svc to email managers).
   *
   * Bypasses the in-memory dedupe set so admins can re-send after a fix.
   * The payload's `orgId` is trusted here because the gateway already
   * enforces RBAC (org_admin → own org only; super_admin → any org).
   */
  @MessagePattern(NATS_PATTERNS.REPORT.TRIGGER_ORG_DAILY_DIGEST)
  async triggerOrgDailyDigest(
    @Payload() payload: { orgId: string; date: string },
  ) {
    const orgId = payload.orgId?.trim();
    const date = payload.date?.trim();
    if (!orgId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'orgId is required',
      });
    }
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'date is required and must be YYYY-MM-DD',
      });
    }
    const outcome = await this.orgDailyDigest.emit(orgId, date, {
      force: true,
    });
    return { ok: true as const, orgId, date, ...outcome };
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
    const rosterCount =
      (usersRes as { meta?: { total: number } }).meta?.total ?? users.length;
    const userIds = users.map((u) => u.id);
    if (userIds.length === 0) {
      return {
        rosterCount,
        membersWithData: 0,
        productivityReports: [],
        appUsageSummaries: [],
        breakdown: [],
      };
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
    const membersWithData = new Set(reports.map((r) => r.userId)).size;
    return {
      rosterCount,
      membersWithData,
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

  @MessagePattern(NATS_PATTERNS.REPORT.GET_MY_COMPLIANCE)
  async getMyCompliance(@Payload() payload: ReportQuery) {
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: {
        userId: payload.userId,
        organizationId: payload.orgId,
        reportDate: Between(start, end),
      },
      order: { reportDate: 'DESC' },
    });
    return { rows: reports.map((report) => this.toComplianceRow(report)) };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_TEAM_COMPLIANCE)
  async getTeamCompliance(@Payload() payload: ReportQuery) {
    const { start, end } = this.resolveReportRange(payload);
    const usersRes = await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USERS, {
          userId: payload.userId,
          orgId: payload.orgId,
          teamId: payload.teamId,
          limit: 500,
        })
        .pipe(timeout(10000), catchError(() => of({ data: [] }))),
    );
    const userIds =
      ((usersRes as { data?: Array<{ id: string }> }).data ?? []).map(
        (row) => row.id,
      ) ?? [];
    if (userIds.length === 0) return { rows: [] };
    const reports = await this.reportRepo.find({
      where: {
        organizationId: payload.orgId,
        userId: In(userIds),
        reportDate: Between(start, end),
      },
      order: { reportDate: 'DESC', userId: 'ASC' },
    });
    return {
      rows: reports.map((report) => ({
        userId: report.userId,
        ...this.toComplianceRow(report),
      })),
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_ORG_COMPLIANCE)
  async getOrgCompliance(@Payload() payload: ReportQuery) {
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: {
        organizationId: payload.orgId,
        reportDate: Between(start, end),
      },
      order: { reportDate: 'DESC', userId: 'ASC' },
    });
    return {
      rows: reports.map((report) => ({
        userId: report.userId,
        ...this.toComplianceRow(report),
      })),
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.EXPLAIN_SCORE)
  async explainScore(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      date?: string;
      targetUserId?: string;
      authRole?: string;
    },
  ) {
    const targetUserId = payload.targetUserId ?? payload.userId;
    const date = payload.date?.trim() || new Date().toISOString().slice(0, 10);
    const report = await this.reportRepo.findOne({
      where: {
        userId: targetUserId,
        organizationId: payload.orgId,
        reportDate: date,
      },
    });
    // No row yet (e.g. asking for "today" before the 23:50 cron, or a non-working day).
    // Return a clean, typed "no_data" envelope instead of throwing — the UI can render an empty state.
    if (!report) {
      return {
        date,
        hasData: false,
        reason: 'no_report_for_date' as const,
        score: null,
        confidence: 'n/a' as const,
        confidenceReasons: ['no_report_for_date'],
        fairnessFlags: [] as string[],
        requiresHumanReview: false,
        factors: [] as {
          key: string;
          label: string;
          valuePct: number;
          isPenalty?: boolean;
        }[],
        explanation: null,
        text: 'No productivity row exists for this date yet. Daily rows are generated at 23:50 server time.',
      };
    }
    const score = Number(
      report.policyAdjustedProductivityScore ??
        report.rawProductivityScore ??
        report.productivityPct ??
        0,
    );
    const activePct = (parseFloat(String(report.activeRatio ?? 0)) || 0) * 100;
    const focusPct = (parseFloat(String(report.focusRatio ?? 0)) || 0) * 100;
    const taskPct = (parseFloat(String(report.taskEfficiencyRatio ?? 0)) || 0) * 100;
    const idlePenaltyPct = (parseFloat(String(report.idlePenalty ?? 0)) || 0) * 100;
    const teamIdsRes = (await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USER_TEAM_IDS, {
          userId: payload.userId,
          orgId: payload.orgId,
          targetUserId,
        })
        .pipe(timeout(5000), catchError(() => of({ teamIds: [] }))),
    )) as { teamIds?: string[] };
    const teamIds = Array.isArray(teamIdsRes.teamIds) ? teamIdsRes.teamIds : [];
    const target = await this.resolveTargetForUserDate(
      payload.orgId,
      targetUserId,
      teamIds,
      date,
    );
    const targetStoryPoints = parseFloat(String(target?.expectedStoryPoints ?? '0')) || 0;
    const targetTasks = target?.expectedTasks ?? 0;
    const actualStoryPoints = parseFloat(String(report.storyPointsCompleted ?? '0')) || 0;
    const actualTasks = report.tasksCompleted ?? 0;
    const storyPointsPerformancePct =
      targetStoryPoints > 0 ? (actualStoryPoints / targetStoryPoints) * 100 : null;
    const tasksPerformancePct =
      targetTasks > 0 ? (actualTasks / targetTasks) * 100 : null;
    const factors = [
      {
        key: 'active',
        label: 'Active time',
        valuePct: Math.round(activePct * 100) / 100,
      },
      {
        key: 'focus',
        label: 'Focus time',
        valuePct: Math.round(focusPct * 100) / 100,
      },
      {
        key: 'task_efficiency',
        label: 'Task delivery',
        valuePct: Math.round(taskPct * 100) / 100,
      },
      {
        key: 'idle_penalty',
        label: 'Idle penalty',
        valuePct: Math.round(idlePenaltyPct * 100) / 100,
        isPenalty: true,
      },
    ];
    return {
      date,
      hasData: true,
      reason: null,
      score: Math.round(score * 100) / 100,
      confidence: report.scoreConfidence ?? 'medium',
      confidenceReasons: report.confidenceReasons ?? [],
      fairnessFlags: report.fairnessFlags ?? [],
      requiresHumanReview: Boolean(report.requiresHumanReview),
      factors,
      explanation: {
        activePct: Math.round(activePct * 100) / 100,
        focusPct: Math.round(focusPct * 100) / 100,
        taskEfficiencyPct: Math.round(taskPct * 100) / 100,
        idlePenaltyPct: Math.round(idlePenaltyPct * 100) / 100,
        storyPointsCompleted: parseFloat(String(report.storyPointsCompleted ?? '0')),
        expectedStoryPoints: parseFloat(String(report.expectedStoryPoints ?? '0')),
        overtimeSecs: report.netOvertimeSecs ?? 0,
        target: target
          ? {
              id: target.id,
              period: target.period,
              expectedStoryPoints: targetStoryPoints,
              expectedTasks: targetTasks,
              storyPointsPerformancePct,
              tasksPerformancePct,
            }
          : null,
        policySnapshot: this.canViewSensitiveDetails(payload.authRole)
          ? report.policySnapshot ?? {}
          : {
              attendanceStatus: report.attendanceStatus,
              expectedShiftSecs: report.expectedShiftSecs,
              workMode: (report.policySnapshot?.workModePolicy as { mode?: string } | undefined)
                ?.mode ?? null,
            },
        fairnessFlags: report.fairnessFlags ?? [],
      },
      text: `Your productivity = ${Math.round(score)}% | Active ${Math.round(activePct)}% | Focus ${Math.round(focusPct)}% | Tasks ${Math.round(taskPct)}% | Idle penalty -${Math.round(idlePenaltyPct)}%`,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_EXECUTION_SCORE)
  async getExecutionScore(
    @Payload()
    payload: ReportQuery & {
      targetUserId?: string;
    },
  ) {
    const targetUserId = payload.targetUserId?.trim() || payload.userId;
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: {
        userId: targetUserId,
        organizationId: payload.orgId,
        reportDate: Between(start, end),
      },
      order: { reportDate: 'ASC' },
    });

    if (reports.length === 0) {
      return {
        userId: targetUserId,
        startDate: start,
        endDate: end,
        score: 0,
        hasData: false,
        components: {
          attendanceCompliancePct: null,
          productivityPct: null,
          taskCompletionPct: null,
        },
        weights: {
          attendanceCompliancePct: 0.3,
          productivityPct: 0.4,
          taskCompletionPct: 0.3,
        },
      };
    }

    let attendancePoints = 0;
    const productivityValues: number[] = [];
    let tasksStarted = 0;
    let tasksCompleted = 0;
    let tasksOverdue = 0;

    for (const report of reports) {
      const status = String(report.attendanceStatus ?? '').toLowerCase();
      const attendanceExempt = ['leave', 'holiday', 'off_day'].includes(status);
      if (status === 'present' || status === 'late' || attendanceExempt) {
        attendancePoints += 100;
      }

      const productivityNum = Number(
        report.policyAdjustedProductivityScore ?? report.productivityPct ?? null,
      );
      if (Number.isFinite(productivityNum)) {
        productivityValues.push(productivityNum);
      }

      tasksStarted += report.tasksStarted ?? 0;
      tasksCompleted += report.tasksCompleted ?? 0;
      tasksOverdue += report.tasksOverdue ?? 0;
    }

    const attendanceCompliancePct = this.toBoundedPct(
      attendancePoints / Math.max(reports.length, 1),
    );
    const productivityPct = this.toBoundedPct(
      productivityValues.length > 0
        ? productivityValues.reduce((sum, v) => sum + v, 0) /
            productivityValues.length
        : null,
    );
    const taskCompletionPct = this.toBoundedPct(
      ((tasksCompleted > 0 ? tasksCompleted : 0) /
        Math.max(tasksStarted, tasksCompleted + tasksOverdue, 1)) *
        100,
    );

    const a = attendanceCompliancePct ?? 0;
    const p = productivityPct ?? 0;
    const t = taskCompletionPct ?? 0;
    const score = this.toBoundedPct(a * 0.3 + p * 0.4 + t * 0.3) ?? 0;

    return {
      userId: targetUserId,
      startDate: start,
      endDate: end,
      score,
      hasData: true,
      components: {
        attendanceCompliancePct,
        productivityPct,
        taskCompletionPct,
      },
      weights: {
        attendanceCompliancePct: 0.3,
        productivityPct: 0.4,
        taskCompletionPct: 0.3,
      },
      aggregates: {
        tasksStarted,
        tasksCompleted,
        tasksOverdue,
        daysAnalyzed: reports.length,
      },
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GENERATE_STANDUP_SUMMARY)
  async generateStandupSummary(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      targetUserId?: string;
      date?: string;
      timezone?: string;
    },
  ) {
    const targetUserId = payload.targetUserId?.trim() || payload.userId;
    const tz = payload.timezone?.trim() || 'UTC';
    const date = payload.date?.trim() || todayIsoDateInTimezone(tz);
    const summaryDate = date || new Date().toISOString().slice(0, 10);

    const report = await this.reportRepo.findOne({
      where: {
        userId: targetUserId,
        organizationId: payload.orgId,
        reportDate: summaryDate,
      },
    });

    const taskStats = (await firstValueFrom(
      this.taskClient
        .send(NATS_PATTERNS.TASK.GET_STATS_FOR_USER, {
          userId: targetUserId,
          orgId: payload.orgId,
          startDate: summaryDate,
          endDate: summaryDate,
        })
        .pipe(
          timeout(12_000),
          catchError(() =>
            of({
              tasksStarted: 0,
              tasksCompleted: 0,
              tasksOverdue: 0,
              actualHours: 0,
            }),
          ),
        ),
    )) as {
      tasksStarted?: number;
      tasksCompleted?: number;
      tasksOverdue?: number;
      actualHours?: number;
    };

    const attendanceStatus = report?.attendanceStatus ?? null;
    const productivityScore = this.toBoundedPct(
      Number(report?.policyAdjustedProductivityScore ?? report?.productivityPct ?? null),
    );
    const tasksCompleted = Number(taskStats.tasksCompleted ?? report?.tasksCompleted ?? 0);
    const tasksStarted = Number(taskStats.tasksStarted ?? report?.tasksStarted ?? 0);
    const tasksOverdue = Number(taskStats.tasksOverdue ?? report?.tasksOverdue ?? 0);
    const actualHours = Number(taskStats.actualHours ?? report?.actualHours ?? 0);

    const ruleSummary = this.buildRuleBasedStandup({
      date: summaryDate,
      attendanceStatus,
      productivityScore,
      tasksCompleted,
      tasksStarted,
      tasksOverdue,
      actualHours,
    });

    const prompt = [
      `Date: ${summaryDate}`,
      `Attendance status: ${attendanceStatus ?? 'unknown'}`,
      `Productivity score: ${
        productivityScore != null ? `${productivityScore.toFixed(1)}%` : 'n/a'
      }`,
      `Tasks started: ${tasksStarted}`,
      `Tasks completed: ${tasksCompleted}`,
      `Tasks overdue: ${tasksOverdue}`,
      `Logged hours: ${actualHours.toFixed(2)}`,
      '',
      'Generate a concise standup in exactly three sections: Yesterday, Today, Blockers.',
      'Use bullet points and keep it under 120 words.',
    ].join('\n');

    const llm = await this.generateStandupWithLlm(prompt);
    const summaryText = llm?.summary ?? ruleSummary;
    const source = llm ? 'llm' : 'rule_based';
    const model = llm?.model ?? null;

    const saved = await this.standupSummaryRepo.save(
      this.standupSummaryRepo.create({
        organizationId: payload.orgId,
        userId: payload.userId,
        targetUserId,
        summaryDate,
        summaryText,
        source,
        model,
        context: {
          attendanceStatus,
          productivityScore,
          tasksStarted,
          tasksCompleted,
          tasksOverdue,
          actualHours,
        },
      }),
    );

    return {
      id: saved.id,
      summaryDate: saved.summaryDate,
      targetUserId: saved.targetUserId,
      source: saved.source,
      model: saved.model,
      summary: saved.summaryText,
      createdAt: saved.createdAt,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_TARGETS)
  async listTargets(
    @Payload()
    payload: { userId: string; orgId: string; teamId?: string; targetUserId?: string },
  ) {
    const qb = this.targetRepo
      .createQueryBuilder('t')
      .where('t.organization_id = :orgId', { orgId: payload.orgId })
      .orderBy('t.updated_at', 'DESC');
    if (payload.targetUserId) qb.andWhere('t.user_id = :uid', { uid: payload.targetUserId });
    if (payload.teamId) qb.andWhere('t.team_id = :tid', { tid: payload.teamId });
    return qb.getMany();
  }

  @MessagePattern(NATS_PATTERNS.REPORT.UPSERT_TARGET)
  async upsertTarget(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id?: string;
      teamId?: string | null;
      targetUserId?: string | null;
      period?: 'day' | 'week';
      expectedStoryPoints?: number;
      expectedTasks?: number;
      effectiveFrom?: string;
      effectiveTo?: string;
      isActive?: boolean;
    },
  ) {
    const existing = payload.id
      ? await this.targetRepo.findOne({
          where: { id: payload.id, organizationId: payload.orgId },
        })
      : null;
    const rec = existing ?? this.targetRepo.create({ organizationId: payload.orgId });
    if (payload.targetUserId !== undefined) {
      rec.userId = payload.targetUserId ?? null;
    }
    if (payload.teamId !== undefined) {
      rec.teamId = payload.teamId ?? null;
    }
    rec.period = payload.period ?? rec.period ?? 'day';
    if (payload.expectedStoryPoints !== undefined) {
      rec.expectedStoryPoints =
        payload.expectedStoryPoints != null
          ? String(payload.expectedStoryPoints)
          : null;
    }
    if (payload.expectedTasks !== undefined) {
      rec.expectedTasks =
        payload.expectedTasks != null ? payload.expectedTasks : null;
    }
    if (payload.effectiveFrom !== undefined) {
      rec.effectiveFrom = payload.effectiveFrom ?? null;
    }
    if (payload.effectiveTo !== undefined) {
      rec.effectiveTo = payload.effectiveTo ?? null;
    }
    if (payload.isActive != null) rec.isActive = payload.isActive;
    return this.targetRepo.save(rec);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.TEAM_BENCHMARK)
  async teamBenchmark(
    @Payload()
    payload: ReportQuery & { targetUserId?: string; authRole?: string },
  ) {
    const { start, end } = this.resolveReportRange(payload);
    const usersRes = await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_USERS, {
          userId: payload.userId,
          orgId: payload.orgId,
          teamId: payload.teamId,
          limit: 500,
        })
        .pipe(timeout(10000), catchError(() => of({ data: [] }))),
    );
    const users = (usersRes as { data?: Array<{ id: string }> }).data ?? [];
    const userIds = users.map((u) => u.id);
    if (userIds.length === 0) return { teamAverage: 0, percentile: 0, ranking: [] };
    const reports = await this.reportRepo.find({
      where: {
        organizationId: payload.orgId,
        userId: In(userIds),
        reportDate: Between(start, end),
      },
    });
    const byUser = new Map<string, number[]>();
    for (const r of reports) {
      const val = Number(
        r.policyAdjustedProductivityScore ?? r.rawProductivityScore ?? r.productivityPct ?? 0,
      );
      const arr = byUser.get(r.userId) ?? [];
      arr.push(val);
      byUser.set(r.userId, arr);
    }
    const ranking = userIds
      .map((uid) => {
        const arr = byUser.get(uid) ?? [];
        const avg = arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0;
        const maskUserId = this.canViewSensitiveDetails(payload.authRole)
          ? uid
          : `member_${uid.slice(0, 8)}`;
        return { userId: maskUserId, score: Math.round(avg * 100) / 100 };
      })
      .sort((a, b) => b.score - a.score);
    const teamAverage =
      ranking.length > 0
        ? ranking.reduce((sum, row) => sum + row.score, 0) / ranking.length
        : 0;
    const targetUserId = payload.targetUserId ?? payload.userId;
    const idx = ranking.findIndex((row) =>
      this.canViewSensitiveDetails(payload.authRole)
        ? row.userId === targetUserId
        : row.userId === `member_${targetUserId.slice(0, 8)}`,
    );
    const percentile =
      idx >= 0 && ranking.length > 1
        ? Math.round(((ranking.length - idx - 1) / (ranking.length - 1)) * 100)
        : 0;
    return {
      teamAverage: Math.round(teamAverage * 100) / 100,
      percentile,
      ranking,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.ADVANCED_ANALYTICS)
  async advancedAnalytics(@Payload() payload: ReportQuery) {
    const { start, end } = this.resolveReportRange(payload);
    const reports = await this.reportRepo.find({
      where: {
        userId: payload.userId,
        organizationId: payload.orgId,
        reportDate: Between(start, end),
      },
      order: { reportDate: 'ASC' },
    });
    if (reports.length === 0) {
      return {
        hasData: false,
        reason: 'no_reports_in_range' as const,
        trends: [],
        burnoutRisk: 'low' as const,
        consistencyScore: 0,
        bestWorkingHours: [] as { label: string; confidence: string }[],
      };
    }
    const trends = reports.map((r) => ({
      date: r.reportDate,
      score: Number(r.policyAdjustedProductivityScore ?? r.productivityPct ?? 0) || 0,
      overtimeSecs: Number(r.netOvertimeSecs ?? 0) || 0,
    }));
    const scores = trends.map((t) => t.score);
    const n = scores.length || 1;
    const avg = scores.reduce((a, b) => a + b, 0) / n;
    const variance =
      scores.reduce((sum, s) => sum + (s - avg) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance) || 0;
    const consistencyScore = Math.max(
      0,
      Math.min(100, Math.round((100 - stdDev * 2) * 100) / 100),
    );
    const highOvertimeDays = trends.filter((t) => t.overtimeSecs > 2 * 3600).length;
    const lowScoreDays = trends.filter((t) => t.score < 50).length;
    const burnoutRisk: 'low' | 'medium' | 'high' =
      highOvertimeDays >= 3 || lowScoreDays >= 3
        ? 'high'
        : highOvertimeDays >= 1 || lowScoreDays >= 1
          ? 'medium'
          : 'low';
    return {
      hasData: true,
      reason: null,
      trends,
      burnoutRisk,
      consistencyScore,
      bestWorkingHours: [
        {
          label: '09:00-12:00',
          confidence: 'medium',
        },
      ],
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_APP_USAGE_BREAKDOWN)
  async getAppUsageBreakdown(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      targetUserId: string;
      authRole?: string;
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
    const canSeeSensitive = this.canViewSensitiveDetails(payload.authRole);
    const breakdown = appUsage.map((u, idx) => ({
      appName: u.appName,
      totalSecs: u.totalSecs,
      pctOfDay: totalSecs > 0 ? (u.totalSecs / totalSecs) * 100 : 0,
      category:
        summaries.find((s) => s.appName === u.appName)?.appCategory ?? null,
      ...(canSeeSensitive
        ? {}
        : {
            appName: `app_${idx + 1}`,
          }),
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
      authRole?: string;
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
    const canSeeSensitive = this.canViewSensitiveDetails(payload.authRole);
    const sanitizedActivities = canSeeSensitive
      ? activities
      : activities.map((a) => ({
          startedAt: a.startedAt,
          durationSecs: a.durationSecs,
          appCategory: a.appCategory ?? 'unknown',
        }));
    const byHour: Record<string, typeof activities> = {};
    for (const a of sanitizedActivities) {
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
      activities: sanitizedActivities,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_COMPARISON)
  async getComparison(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      authRole?: string;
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
    const canSeeSensitive = this.canViewSensitiveDetails(payload.authRole);
    const comparison = userIds.map((uid) => ({
      userId: uid,
      productivityReports: reports.filter((r) => r.userId === uid),
      appUsageSummaries: summaries
        .filter((s) => s.userId === uid)
        .map((s, idx) =>
          canSeeSensitive
            ? s
            : {
                ...s,
                appName: `app_${idx + 1}`,
              },
        ),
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
    const userIds = users.map((u) => u.id);
    const today =
      todayIsoDateInTimezone(tz) ?? new Date().toISOString().slice(0, 10);

    const [heartbeats, activeSessionsBulk, summariesBulk, reports] =
      await Promise.all([
        userIds.length > 0
          ? this.redis.mget(...userIds.map((id) => `heartbeat:${id}`))
          : Promise.resolve([] as Array<string | null>),
        firstValueFrom(
          this.timeClient
            .send(NATS_PATTERNS.TIME.GET_ACTIVE_SESSIONS_BULK, {
              orgId,
              userIds,
              timezone: tz,
              date: today,
            })
            .pipe(
              timeout(10000),
              catchError(() => of({ sessions: {} })),
            ),
        ),
        firstValueFrom(
          this.timeClient
            .send(NATS_PATTERNS.TIME.SUMMARY_TODAY_BULK, {
              orgId,
              userIds,
              timezone: tz,
            })
            .pipe(
              timeout(15000),
              catchError(() => of({ summaries: {} })),
            ),
        ),
        userIds.length > 0
          ? this.reportRepo.find({
              where: {
                organizationId: orgId,
                reportDate: today,
                userId: In(userIds),
              },
            })
          : ([] as ProductivityReport[]),
      ]);

    const sessionsByUser = (
      activeSessionsBulk as {
        sessions?: Record<
          string,
          {
            status: string;
            checkedInAt: Date;
          } | null
        >;
      }
    ).sessions ?? {};
    const summariesByUser = (
      summariesBulk as {
        summaries?: Record<
          string,
          {
            productivityPct?: number | null;
            policyAdjustedProductivityPct?: number | null;
          }
        >;
      }
    ).summaries ?? {};
    const reportByUser = new Map(
      reports.map((r): [string, ProductivityReport] => [r.userId, r]),
    );

    const result = users.map((u, idx) => {
      const heartbeatRaw = heartbeats[idx];
      const activeSession = sessionsByUser[u.id] ?? null;
      const summaryToday = summariesByUser[u.id];
      const report = reportByUser.get(u.id);

        let status = 'offline';
        let currentApp: string | null = null;
        let activeTabUrl: string | null = null;
        let lastHeartbeatAt: string | null = null;
        const checkedIn = Boolean(activeSession);
        let agentRunning = false;
        if (heartbeatRaw) {
          try {
            const h = JSON.parse(heartbeatRaw) as {
              status?: string;
              app?: string;
              activeTabUrl?: string | null;
              ts?: number;
            };
            agentRunning = true;
            lastHeartbeatAt =
              typeof h.ts === 'number' && Number.isFinite(h.ts)
                ? new Date(h.ts).toISOString()
                : new Date().toISOString();
            currentApp = h.app ?? null;
            activeTabUrl =
              typeof h.activeTabUrl === 'string' && h.activeTabUrl.trim()
                ? h.activeTabUrl.trim()
                : null;
            if (!checkedIn) {
              status = 'offline';
            } else if (activeSession?.status === 'on_break') {
              status = 'on_break';
            } else {
              status = h.status === 'idle' ? 'idle' : 'active';
            }
          } catch {
            agentRunning = true;
            status = !checkedIn
              ? 'offline'
              : activeSession?.status === 'on_break'
                ? 'on_break'
                : 'active';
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
          currentApp: agentRunning ? currentApp : null,
          activeTabUrl: agentRunning ? activeTabUrl : null,
          agentRunning,
          lastHeartbeatAt,
          checkedIn,
          productivityPctToday:
            report?.policyAdjustedProductivityScore != null
              ? Number(report.policyAdjustedProductivityScore)
              : productivityPctToday,
          tasksCompletedToday: report?.tasksCompleted ?? 0,
          checkinTime: activeSession?.checkedInAt ?? null,
          attendanceStatus: report?.attendanceStatus ?? null,
          overtimeSecsToday: report?.netOvertimeSecs ?? 0,
          isLateToday: report?.isLate ?? false,
        };
      });
    const privacy = await this.timeIntelligence.getPrivacy(orgId);
    if (privacy.mode === 'off') {
      return {
        employees: [],
        privacyMode: 'off',
        message: 'Individual productivity dashboard is disabled by org policy',
      };
    }
    if (privacy.mode === 'aggregate') {
      const scores = result
        .map((e) => e.productivityPctToday)
        .filter((v): v is number => typeof v === 'number');
      const avg =
        scores.length > 0
          ? Math.round(
              (scores.reduce((a, b) => a + b, 0) / scores.length) * 10,
            ) / 10
          : null;
      return {
        privacyMode: 'aggregate',
        employeeCount: result.length,
        activeCount: result.filter((e) => e.status !== 'offline').length,
        avgProductivityPctToday: avg,
        employees: result.map((e) => ({
          userId: e.userId,
          name: e.name,
          avatar: e.avatar,
          status: e.status,
          productivityPctToday: null,
          tasksCompletedToday: null,
          checkinTime: e.checkinTime,
          attendanceStatus: e.attendanceStatus,
          overtimeSecsToday: null,
          isLateToday: null,
          currentApp: null,
          activeTabUrl: null,
          agentRunning: e.agentRunning,
          lastHeartbeatAt: e.lastHeartbeatAt,
          checkedIn: e.checkedIn,
        })),
      };
    }
    return { employees: result, privacyMode: 'full' };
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
      productivityPercentToday:
        typeof summaryToday.policyAdjustedProductivityPct === 'number'
          ? summaryToday.policyAdjustedProductivityPct
          : productivityPercentToday,
      tasksDoneToday: tasksStats.tasksCompleted ?? 0,
      attendanceStatusToday: summaryToday.attendanceStatus ?? 'present',
      overtimeSecondsToday: summaryToday.netOvertimeSecs ?? 0,
      isLateToday: Boolean(summaryToday.isLate),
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
      authRole?: string;
      targetUserId?: string;
      teamId?: string;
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
          authRole: payload.authRole,
          targetUserId: payload.targetUserId,
          teamId: payload.teamId,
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

  @MessagePattern(NATS_PATTERNS.REPORT.GET_PRODUCTIVITY_EXPORT_DATA)
  async getProductivityExportData(@Payload() payload: ReportQuery) {
    const { start, end } = this.resolveReportRange(payload);
    return this.productivityExportData.loadBundle({
      callerUserId: payload.userId,
      orgId: payload.orgId,
      startDate: start,
      endDate: end,
      authRole: payload.authRole,
      targetUserId: payload.targetUserId,
      teamId: payload.teamId,
    });
  }

  @MessagePattern(NATS_PATTERNS.REPORT.GET_DRILLDOWN_DAY)
  async getDrilldownDay(
    @Payload()
    payload: {
      userId: string; // caller
      orgId: string;
      targetUserId: string;
      date: string; // YYYY-MM-DD
      timezone?: string;
      authRole?: string;
    },
  ) {
    const d = payload.date?.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Invalid date; use YYYY-MM-DD',
      });
    }
    const tz = payload.timezone?.trim() || 'UTC';

    // Basic role gate: manager/org_admin/super_admin only (gateway also enforces).
    const role = (payload.authRole ?? '').toLowerCase();
    if (!['manager', 'org_admin', 'super_admin'].includes(role)) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Forbidden' });
    }

    // Pull the daily report row + app usage for that day.
    const report = await this.reportRepo.findOne({
      where: {
        userId: payload.targetUserId,
        organizationId: payload.orgId,
        reportDate: d,
      },
    });

    const apps = await this.usageRepo.find({
      where: { userId: payload.targetUserId, reportDate: d },
      order: { totalSecs: 'DESC' as const },
      take: 20,
    });

    // Attach day-level task stats using task-svc range stats for the same day.
    const taskSummary = await firstValueFrom(
      this.taskClient
        .send(NATS_PATTERNS.TASK.GET_RANGE_STATS, {
          userId: payload.userId,
          orgId: payload.orgId,
          authRole: payload.authRole,
          targetUserId: payload.targetUserId,
          scope: 'assigned_to',
          startDate: d,
          endDate: d,
          timezone: tz,
          compareToPrevious: false,
        })
        .pipe(timeout(10000), catchError(() => of(null))),
    );

    return {
      date: d,
      timezone: tz,
      userId: payload.targetUserId,
      report,
      topApps: apps,
      taskSummary,
      explainability:
        report == null
          ? null
          : {
              policyAdjustedProductivityScore:
                report.policyAdjustedProductivityScore,
              rawProductivityScore: report.rawProductivityScore,
              productivityPct: report.productivityPct,
              activeRatio: report.activeRatio,
              focusRatio: report.focusRatio,
              taskEfficiencyRatio: report.taskEfficiencyRatio,
              idlePenalty: report.idlePenalty,
              policySnapshot: report.policySnapshot,
              fairnessFlags: report.fairnessFlags,
              confidenceReasons: report.confidenceReasons,
              scoreConfidence: report.scoreConfidence,
              requiresHumanReview: report.requiresHumanReview,
            },
    };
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

  @MessagePattern(NATS_PATTERNS.REPORT.GET_EXPORT_DOWNLOAD_URL)
  async getExportDownloadUrl(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      exportId: string;
      disposition?: 'inline' | 'attachment';
    },
  ) {
    const rec = await this.exportRepo.findOne({
      where: { id: payload.exportId, requestedBy: payload.userId },
    });
    if (!rec) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Export not found',
      });
    }
    if (rec.status !== 'ready' || !rec.filePath) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Export is not ready for download yet',
      });
    }
    if (!this.s3) {
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Storage client unavailable',
      });
    }
    const format = (rec.format ?? 'pdf').toLowerCase();
    const contentType =
      format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf';
    // Choose disposition: 'inline' lets the browser's PDF viewer open the file
    // in a new tab; 'attachment' forces a download. Default = attachment.
    const disposition: 'inline' | 'attachment' =
      payload.disposition === 'inline' ? 'inline' : 'attachment';
    const safeFilename = `taskio-productivity-${rec.id.slice(0, 8)}.${format === 'csv' ? 'csv' : 'pdf'}`;
    const responseContentDisposition = `${disposition}; filename="${safeFilename}"`;

    const expiresInSec = 24 * 3600;
    const getObject = new GetObjectCommand({
      Bucket: this.s3Bucket,
      Key: rec.filePath,
      ResponseContentType: contentType,
      ResponseContentDisposition: responseContentDisposition,
    });
    const downloadUrl = await (
      getSignedUrl as unknown as (
        client: S3Client,
        command: typeof getObject,
        opts: { expiresIn: number },
      ) => Promise<string>
    )(this.s3Presign ?? this.s3, getObject, { expiresIn: expiresInSec });
    return {
      exportId: rec.id,
      format,
      filename: safeFilename,
      contentType,
      disposition,
      downloadUrl,
      expiresInSec,
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_ALERTS)
  async listAlerts(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number | string;
      limit?: number | string;
    },
  ) {
    const page = Math.max(1, Number(payload.page) || 1);
    const limit = Math.min(
      500,
      Math.max(1, Number(payload.limit) || 20),
    );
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

  @MessagePattern(NATS_PATTERNS.REPORT.LIST_THRESHOLDS)
  async listThresholds(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number | string;
      limit?: number | string;
    },
  ) {
    const page = Math.max(1, Number(payload.page) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number(payload.limit) || 20),
    );
    const [rows, total] = await this.thresholdRepo.findAndCount({
      where: { organizationId: payload.orgId, isActive: true },
      order: { createdAt: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const data = rows.map((row) => ({
      ...row,
      metricLabel: kpiMetricLabel(row.metricName),
    }));
    return {
      data,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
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
    const metricName = normalizeKpiMetricName(payload.metricName);
    let rec = await this.thresholdRepo.findOne({
      where: { organizationId: payload.orgId, metricName, isActive: true },
    });
    if (rec) {
      rec.warningThreshold =
        payload.warningThreshold != null
          ? String(payload.warningThreshold)
          : null;
      rec.criticalThreshold =
        payload.criticalThreshold != null
          ? String(payload.criticalThreshold)
          : null;
      if (payload.alertManager != null) rec.alertManager = payload.alertManager;
      if (payload.alertEmployee != null) rec.alertEmployee = payload.alertEmployee;
    } else {
      rec = this.thresholdRepo.create({
        organizationId: payload.orgId,
        metricName,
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
      });
    }
    return this.thresholdRepo.save(rec);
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
    if (payload.metricName != null) {
      existing.metricName = normalizeKpiMetricName(String(payload.metricName));
    }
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

  @MessagePattern(NATS_PATTERNS.REPORT.PROJECT_HEALTH)
  async projectHealth(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      projectId: string;
      authRole?: string;
    },
  ) {
    await this.assertProjectView(payload);
    return this.projectReports.health(payload.projectId);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PLANNED_VS_ACTUAL)
  async plannedVsActual(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      authRole?: string;
      projectId: string;
      from: string;
      to: string;
      filterUserId?: string;
    },
  ) {
    return this.timeIntelligence.plannedVsActual(payload);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.UTILIZATION)
  async utilization(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      authRole?: string;
      from: string;
      to: string;
      filterUserId?: string;
    },
  ) {
    return this.timeIntelligence.utilization(payload);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.BILLABLE_BY_PROJECT)
  async billableByProject(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      authRole?: string;
      from: string;
      to: string;
      projectId?: string;
    },
  ) {
    return this.timeIntelligence.billableByProject(payload);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PRODUCTIVITY_PRIVACY_GET)
  async getProductivityPrivacy(
    @Payload() payload: { orgId: string },
  ) {
    return this.timeIntelligence.getPrivacy(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.REPORT.PRODUCTIVITY_PRIVACY_UPDATE)
  async updateProductivityPrivacy(
    @Payload()
    payload: {
      orgId: string;
      authRole?: string;
      mode: 'full' | 'aggregate' | 'off';
    },
  ) {
    return this.timeIntelligence.updatePrivacy(
      payload.orgId,
      payload.authRole,
      payload.mode,
    );
  }

  @MessagePattern(NATS_PATTERNS.REPORT.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const [reports, targets, thresholds, alerts] = await Promise.all([
      this.reportRepo.find({ where: { organizationId: orgId } }),
      this.targetRepo.find({ where: { organizationId: orgId } }),
      this.thresholdRepo.find({ where: { organizationId: orgId } }),
      this.alertRepo.find({ where: { organizationId: orgId } }),
    ]);
    return {
      reports,
      targets,
      thresholds,
      alerts,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.REPORT.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    await this.alertRepo.delete({ organizationId: orgId });
    await this.thresholdRepo.delete({ organizationId: orgId });
    await this.targetRepo.delete({ organizationId: orgId });
    const result = await this.reportRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      reportsRemoved: result.affected ?? 0,
    };
  }
}
