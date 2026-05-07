import { Injectable, Inject, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { NATS_PATTERNS, resolveS3Config } from '@rwptms/shared';
import { ReportExport } from './entities';
import { ReportGeneratorService } from './services/report-generator.service';
import { KpiEvaluatorService } from './services/kpi-evaluator.service';
import { ProjectReportsService } from './services/project-reports.service';
import { ProductivityExportDataService } from './services/productivity-export-data.service';
import { buildTaskioProductivityPdf } from './services/taskio-productivity-pdf';

@Injectable()
export class ReportSvcCron {
  private readonly logger = new Logger(ReportSvcCron.name);
  private readonly s3: S3Client | null = null;
  private readonly bucket: string;

  constructor(
    @InjectRepository(ReportExport)
    private readonly exportRepo: Repository<ReportExport>,
    private readonly reportGenerator: ReportGeneratorService,
    private readonly kpiEvaluator: KpiEvaluatorService,
    private readonly config: ConfigService,
    private readonly projectReports: ProjectReportsService,
    private readonly productivityExportData: ProductivityExportDataService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  /** §8 — CFD snapshots: status counts per project (tasks DB). Midnight UTC. */
  @Cron(CronExpression.EVERY_DAY_AT_MIDNIGHT)
  async snapshotIssueStatusForCfd() {
    await this.projectReports.insertIssueStatusSnapshots();
  }

  private readonly digestSentByOrgDate = new Set<string>();

  /** Generate daily reports for all users (spec 9.2). Run at 23:50 daily. */
  @Cron('50 23 * * *')
  async generateAllDailyReports() {
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const dateStr = yesterday.toISOString().slice(0, 10);
    let orgs: { id: string }[] = [];
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_ORGS, { page: 1, limit: 500 })
          .pipe(
            timeout(8000),
            catchError(() => of({ data: [] as { id: string }[] })),
          ),
      );
      orgs = (res as { data?: { id: string }[] }).data ?? [];
    } catch {
      return;
    }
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
          const report = await this.reportGenerator.generateDailyReport(
            uid,
            org.id,
            dateStr,
          );
          await this.kpiEvaluator.evaluateKpiThresholds(uid, org.id, report);
          const status = String(report.attendanceStatus ?? '').toLowerCase();
          const attendanceExempt = ['leave', 'holiday', 'off_day'].includes(
            status,
          );
          this.eventClient.emit('report.daily_summary_ready', {
            userId: uid,
            orgId: org.id,
            reportDate: dateStr,
            productivityScore:
              report.policyAdjustedProductivityScore ?? report.productivityPct,
            attendanceStatus: report.attendanceStatus,
            attendanceExempt,
            tasksCompleted: report.tasksCompleted ?? 0,
            tasksOverdue: report.tasksOverdue ?? 0,
            totalWorkSecs: report.totalWorkSecs ?? 0,
            activeSecs: report.activeSecs ?? 0,
            idleSecs: report.idleSecs ?? 0,
            focusSecs: report.focusSecs ?? 0,
            netOvertimeSecs: report.netOvertimeSecs ?? 0,
            scoreConfidence: report.scoreConfidence,
            requiresHumanReview: report.requiresHumanReview,
            topApp: report.topApp ?? null,
            productiveAppPct: report.productiveAppPct ?? null,
          });
        } catch (err) {
          this.logger.warn(
            `daily report failed for user=${uid} org=${org.id}: ${(err as Error)?.message ?? 'unknown'}`,
          );
        }
      }
      // Per-org manager digest: build the bundle, render PDF, emit one event.
      try {
        await this.emitOrgDailyDigest(org.id, dateStr);
      } catch (err) {
        this.logger.warn(
          `org daily digest failed for org=${org.id}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
  }

  /**
   * Build the same bundle as the manual export for this single day, render the
   * PDF, compute org-wide top apps from the per-user `topApp` field, and emit
   * `report.org_daily_digest_ready` for notif-svc to email managers.
   *
   * The bundle helper requires a real caller userId in the org (assertSameOrg
   * runs inside user-svc). We pick the first manager / org_admin / super_admin
   * as the system caller; if none exists the digest is skipped entirely.
   */
  private async emitOrgDailyDigest(orgId: string, dateStr: string) {
    // Feature flag — operators can disable manager emails at deploy time.
    const enabled =
      String(this.config.get('DAILY_DIGEST_EMAILS_ENABLED') ?? 'true').toLowerCase() !== 'false';
    if (!enabled) return;

    // Idempotency: don't double-send if the cron is invoked twice per day
    // (process restarts, manual trigger, etc.).
    const dedupeKey = `${orgId}:${dateStr}`;
    if (this.digestSentByOrgDate.has(dedupeKey)) return;
    this.digestSentByOrgDate.add(dedupeKey);
    // Trim old keys so the set doesn't grow unbounded over weeks.
    if (this.digestSentByOrgDate.size > 5000) {
      this.digestSentByOrgDate.clear();
    }

    const recipientsRes = (await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_ORG_MANAGERS, { orgId })
        .pipe(
          timeout(8000),
          catchError(() =>
            of({ recipients: [] as { id: string; role: string }[] }),
          ),
        ),
    )) as {
      recipients?: { id: string; role: string }[];
    };
    const recipients = recipientsRes?.recipients ?? [];
    if (recipients.length === 0) return;
    // Prefer super_admin > org_admin > manager as the system caller.
    const orderedRoles = ['super_admin', 'org_admin', 'manager'];
    const systemCaller =
      recipients.find((r) =>
        orderedRoles.includes(String(r.role).toLowerCase()),
      ) ?? recipients[0];
    const bundle = await this.productivityExportData.loadBundle({
      callerUserId: systemCaller.id,
      orgId,
      startDate: dateStr,
      endDate: dateStr,
      authRole: String(systemCaller.role || 'org_admin').toLowerCase(),
    });

    if ((bundle.rows ?? []).length === 0) {
      // Nothing to email — skip rather than send an empty digest.
      return;
    }

    // Org-wide top apps from per-user topApp signal (lightweight, no extra RPC).
    const topAppCounts = new Map<string, { users: number; secs: number }>();
    for (const row of bundle.rows) {
      const name = (row.topApp ?? '').trim();
      if (!name) continue;
      const prev = topAppCounts.get(name) ?? { users: 0, secs: 0 };
      prev.users += 1;
      prev.secs += Number(row.activeSecs ?? 0) || 0;
      topAppCounts.set(name, prev);
    }
    const topApps = [...topAppCounts.entries()]
      .map(([name, v]) => ({
        name,
        users: v.users,
        hours: Math.round((v.secs / 3600) * 100) / 100,
      }))
      .sort((a, b) => b.users - a.users || b.hours - a.hours)
      .slice(0, 5);

    let pdfBase64: string | null = null;
    try {
      const pdfBuf = await buildTaskioProductivityPdf(bundle);
      pdfBase64 = pdfBuf.toString('base64');
    } catch (err) {
      this.logger.warn(
        `pdf render failed for org=${orgId} date=${dateStr}: ${(err as Error)?.message ?? 'unknown'}`,
      );
    }

    this.eventClient.emit('report.org_daily_digest_ready', {
      orgId,
      reportDate: dateStr,
      bundleSummary: bundle.summary,
      scope: bundle.scope,
      rows: bundle.rows,
      userSummaries: bundle.userSummaries ?? [],
      topApps,
      pdfBase64,
    });
  }

  /** Emit task.overdue for each overdue task. Run at 01:00 daily. */
  @Cron('0 1 * * *')
  async detectOverdueTasks() {
    let orgs: { id: string }[] = [];
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LIST_ORGS, { page: 1, limit: 500 })
          .pipe(
            timeout(8000),
            catchError(() => of({ data: [] as { id: string }[] })),
          ),
      );
      orgs = (res as { data?: { id: string }[] }).data ?? [];
    } catch {
      return;
    }
    for (const org of orgs) {
      let tasks: { taskId: string; userId: string | null }[] = [];
      try {
        tasks = (await firstValueFrom(
          this.taskClient
            .send(NATS_PATTERNS.TASK.GET_OVERDUE_TASKS, { orgId: org.id })
            .pipe(
              timeout(10000),
              catchError(() => of([])),
            ),
        )) as { taskId: string; userId: string | null }[];
      } catch {
        continue;
      }
      for (const t of tasks) {
        this.eventClient.emit('task.overdue', {
          taskId: t.taskId,
          userId: t.userId,
          organizationId: org.id,
        });
      }
    }
  }

  /** Delete expired export files from S3, set status to deleted. Run at 03:00 daily. */
  @Cron('0 3 * * *')
  async cleanupExpiredExports() {
    const expired = await this.exportRepo.find({
      where: { expiresAt: LessThan(new Date()), status: 'ready' as const },
    });
    for (const ex of expired) {
      if (ex.filePath && this.s3) {
        try {
          await this.s3.send(
            new DeleteObjectCommand({ Bucket: this.bucket, Key: ex.filePath }),
          );
        } catch {
          // ignore
        }
      }
      await this.exportRepo.update(ex.id, { status: 'deleted' });
    }
  }
}
