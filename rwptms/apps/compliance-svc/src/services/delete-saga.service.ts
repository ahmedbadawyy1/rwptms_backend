import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { RpcException } from '@nestjs/microservices';
import { NATS_PATTERNS, resolveS3Config } from '@rwptms/shared';
import { ComplianceJob } from '../entities';
import {
  DeleteObjectsCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';

type DeleteStep = {
  name: string;
  pattern: string;
  client: ClientProxy;
};

@Injectable()
export class DeleteSagaService {
  private readonly logger = new Logger(DeleteSagaService.name);

  /** Steps that must succeed or the saga is marked failed (org may be partially deleted). */
  private static readonly CRITICAL_STEPS = new Set(['billing', 'user', 'auth']);

  constructor(
    @InjectRepository(ComplianceJob)
    private readonly jobRepo: Repository<ComplianceJob>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
    @Inject('SCREENSHOT_SERVICE') private readonly screenshotClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
    @Inject('NOTIF_SERVICE') private readonly notifClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
    @Inject('SUPPORT_SERVICE') private readonly supportClient: ClientProxy,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('PLATFORM_SERVICE') private readonly platformClient: ClientProxy,
    @Inject('EXPORT_S3') private readonly s3: S3Client,
    private readonly config: ConfigService,
  ) {}

  private deleteSteps(): DeleteStep[] {
    return [
      { name: 'billing', pattern: NATS_PATTERNS.BILLING.DELETE_ORG_DATA, client: this.billingClient },
      { name: 'task', pattern: NATS_PATTERNS.TASK.DELETE_ORG_DATA, client: this.taskClient },
      { name: 'project', pattern: NATS_PATTERNS.PROJECT.DELETE_ORG_DATA, client: this.projectClient },
      { name: 'time', pattern: NATS_PATTERNS.TIME.DELETE_ORG_DATA, client: this.timeClient },
      { name: 'comm', pattern: NATS_PATTERNS.COMM.DELETE_ORG_DATA, client: this.commClient },
      { name: 'screenshot', pattern: NATS_PATTERNS.SCREENSHOT.DELETE_ORG_DATA, client: this.screenshotClient },
      { name: 'agent', pattern: NATS_PATTERNS.AGENT.DELETE_ORG_DATA, client: this.agentClient },
      { name: 'report', pattern: NATS_PATTERNS.REPORT.DELETE_ORG_DATA, client: this.reportClient },
      { name: 'notif', pattern: NATS_PATTERNS.NOTIF.DELETE_ORG_DATA, client: this.notifClient },
      { name: 'admin', pattern: NATS_PATTERNS.ADMIN.DELETE_ORG_DATA, client: this.adminClient },
      { name: 'notion', pattern: NATS_PATTERNS.NOTION.DELETE_ORG_DATA, client: this.notionClient },
      { name: 'meeting', pattern: NATS_PATTERNS.MEETING.DELETE_ORG_DATA, client: this.meetingClient },
      { name: 'support', pattern: NATS_PATTERNS.SUPPORT.DELETE_ORG_DATA, client: this.supportClient },
      { name: 'user', pattern: NATS_PATTERNS.USER.DELETE_ORG_DATA, client: this.userClient },
      { name: 'auth', pattern: NATS_PATTERNS.AUTH.DELETE_ORG_DATA, client: this.authClient },
    ];
  }

  async requestDelete(
    orgId: string,
    userId: string,
    confirm: boolean,
  ): Promise<ComplianceJob> {
    if (!confirm) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Set confirm: true to request org deletion',
      });
    }

    const hold = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.CHECK_LEGAL_HOLD, { orgId }),
    ).catch(() => ({ legalHold: false }));

    if (hold?.legalHold) {
      throw new RpcException({
        code: 'LEGAL_HOLD_ACTIVE',
        message: 'Organization is under legal hold — deletion blocked',
      });
    }

    return this.jobRepo.save(
      this.jobRepo.create({
        orgId,
        requestedByUserId: userId,
        type: 'delete',
        status: 'pending_approval',
        result: {
          message:
            'Deletion request submitted — platform operator will review within 30 days',
        },
      }),
    );
  }

  async approveDelete(jobId: string, operatorId: string): Promise<ComplianceJob> {
    const job = await this.jobRepo.findOne({ where: { id: jobId, type: 'delete' } });
    if (!job) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Delete job not found' });
    }
    if (job.status !== 'pending_approval') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Job is not pending approval',
      });
    }

    await this.jobRepo.update(jobId, { status: 'in_progress' });

    const stepResults: Record<string, unknown> = {};

    try {
      await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.UPDATE_ORG_STATUS, {
          targetOrgId: job.orgId,
          isActive: false,
        }),
      ).catch(() => null);
      stepResults.orgSuspended = true;

      for (const step of this.deleteSteps()) {
        try {
          stepResults[step.name] = await firstValueFrom(
            step.client.send(step.pattern, {
              orgId: job.orgId,
              callerService: 'compliance-svc',
            }),
          );
        } catch (err) {
          const message = err instanceof Error ? err.message : 'delete step failed';
          this.logger.error(`Delete step ${step.name} for org ${job.orgId}: ${message}`);
          stepResults[step.name] = { error: message };
        }
      }

      const purgedKeys = await this.purgeExportPrefix(job.orgId);
      stepResults.complianceExportsPurged = purgedKeys;

      const outcome = this.resolveDeleteOutcome(stepResults);
      await this.jobRepo.update(jobId, {
        status: outcome.status,
        completedAt: new Date(),
        errorMessage: outcome.errorMessage ?? null,
        result: {
          message: outcome.message,
          operatorId,
          steps: stepResults,
        },
      });
      await this.logPlatformDeleteAudit(
        job.orgId,
        jobId,
        operatorId,
        outcome.status,
        stepResults,
      );
    } catch (err) {
      await this.jobRepo.update(jobId, {
        status: 'failed',
        errorMessage: err instanceof Error ? err.message : 'Delete saga failed',
        result: { operatorId, steps: stepResults },
      });
      const job = await this.jobRepo.findOne({ where: { id: jobId } });
      if (job) {
        await this.logPlatformDeleteAudit(
          job.orgId,
          jobId,
          operatorId,
          'failed',
          stepResults,
        );
      }
    }

    return (await this.jobRepo.findOne({ where: { id: jobId } }))!;
  }

  async listDeletionRequests(
    page = 1,
    limit = 50,
    status?: ComplianceJob['status'],
  ): Promise<{
    items: Array<{
      jobId: string;
      orgId: string;
      requestedByUserId: string;
      status: ComplianceJob['status'];
      errorMessage: string | null;
      createdAt: Date;
      updatedAt: Date;
      completedAt: Date | null;
    }>;
    total: number;
    page: number;
    limit: number;
  }> {
    const safePage = Math.max(1, page);
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const where: { type: 'delete'; status?: ComplianceJob['status'] } = { type: 'delete' };
    if (status) where.status = status;

    const [jobs, total] = await this.jobRepo.findAndCount({
      where,
      order: { createdAt: 'DESC' },
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    });

    return {
      items: jobs.map((job) => ({
        jobId: job.id,
        orgId: job.orgId,
        requestedByUserId: job.requestedByUserId,
        status: job.status,
        errorMessage: job.errorMessage,
        createdAt: job.createdAt,
        updatedAt: job.updatedAt,
        completedAt: job.completedAt,
      })),
      total,
      page: safePage,
      limit: safeLimit,
    };
  }

  private stepFailed(result: unknown): boolean {
    return Boolean(
      result &&
        typeof result === 'object' &&
        'error' in result &&
        typeof (result as { error?: unknown }).error === 'string',
    );
  }

  private resolveDeleteOutcome(stepResults: Record<string, unknown>): {
    status: 'completed' | 'failed';
    message: string;
    errorMessage?: string;
  } {
    const criticalFailed = [...DeleteSagaService.CRITICAL_STEPS].filter((name) =>
      this.stepFailed(stepResults[name]),
    );
    if (criticalFailed.length > 0) {
      const detail = criticalFailed.join(', ');
      return {
        status: 'failed',
        message: `Org deletion saga failed — critical steps: ${detail}`,
        errorMessage: `Critical delete steps failed: ${detail}`,
      };
    }

    const nonCriticalFailed = Object.entries(stepResults).filter(
      ([name, value]) =>
        name !== 'orgSuspended' &&
        name !== 'complianceExportsPurged' &&
        this.stepFailed(value),
    );
    if (nonCriticalFailed.length > 0) {
      return {
        status: 'completed',
        message: 'Org deletion saga completed with non-critical step errors',
      };
    }

    return { status: 'completed', message: 'Org deletion saga completed' };
  }

  private async purgeExportPrefix(orgId: string): Promise<number> {
    const bucket =
      this.config.get<string>('COMPLIANCE_EXPORT_BUCKET') ??
      resolveS3Config(this.config, 'rwptms-exports').bucket;
    const prefix = `exports/${orgId}/`;
    let deleted = 0;
    let continuationToken: string | undefined;
    do {
      const listed = await this.s3.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      const keys = (listed.Contents ?? [])
        .map((o) => o.Key)
        .filter((k): k is string => Boolean(k));
      if (keys.length > 0) {
        await this.s3.send(
          new DeleteObjectsCommand({
            Bucket: bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })) },
          }),
        );
        deleted += keys.length;
      }
      continuationToken = listed.IsTruncated
        ? listed.NextContinuationToken
        : undefined;
    } while (continuationToken);
    return deleted;
  }

  private async logPlatformDeleteAudit(
    orgId: string,
    jobId: string,
    operatorId: string,
    status: string,
    steps: Record<string, unknown>,
  ): Promise<void> {
    const action =
      status === 'completed'
        ? 'compliance.delete_completed'
        : 'compliance.delete_failed';
    await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.AUDIT_LOG, {
        operatorId,
        operatorEmail: 'compliance-svc@system',
        action,
        targetOrgId: orgId,
        resourceType: 'compliance_job',
        resourceId: jobId,
        newValues: { status, steps },
      }),
    ).catch((err: unknown) => {
      const message = err instanceof Error ? err.message : 'platform audit failed';
      this.logger.warn(`Platform audit log failed for delete job ${jobId}: ${message}`);
    });
  }
}
