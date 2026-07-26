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
import { OrgDailyDigestService } from './services/org-daily-digest.service';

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
    private readonly orgDailyDigest: OrgDailyDigestService,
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
      // Per-org manager digest: delegate to the dedicated service so the
      // exact same pipeline can be reused by the admin manual trigger.
      try {
        const outcome = await this.orgDailyDigest.emit(org.id, dateStr);
        if (!outcome.emitted) {
          this.logger.log(
            `org daily digest skipped for org=${org.id} date=${dateStr} reason=${outcome.reason}`,
          );
        }
      } catch (err) {
        this.logger.warn(
          `org daily digest failed for org=${org.id}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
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
          assigneeId: t.userId,
          organizationId: org.id,
          orgId: org.id,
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
