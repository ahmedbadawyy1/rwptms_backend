import { Injectable, Inject, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, resolveS3Config } from '@rwptms/shared';
import { ComplianceJob } from '../entities';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { S3Client } from '@aws-sdk/client-s3';
import { ConfigService } from '@nestjs/config';
import { buildGdprExportZip } from '../utils/build-gdpr-export-zip';

type ExportSource = {
  key: string;
  pattern: string;
  client: ClientProxy;
};

@Injectable()
export class ExportOrchestratorService {
  private readonly logger = new Logger(ExportOrchestratorService.name);

  constructor(
    @InjectRepository(ComplianceJob)
    private readonly jobRepo: Repository<ComplianceJob>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('SCREENSHOT_SERVICE') private readonly screenshotClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
    @Inject('NOTIF_SERVICE') private readonly notifClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
    @Inject('NOTION_SERVICE') private readonly notionClient: ClientProxy,
    @Inject('SUPPORT_SERVICE') private readonly supportClient: ClientProxy,
    @Inject('MEETING_SERVICE') private readonly meetingClient: ClientProxy,
    @Inject('BILLING_SERVICE') private readonly billingClient: ClientProxy,
    @Inject('AUTH_SERVICE') private readonly authClient: ClientProxy,
    @Inject('EXPORT_S3') private readonly s3: S3Client,
    private readonly config: ConfigService,
  ) {}

  private exportSources(): ExportSource[] {
    return [
      { key: 'user', pattern: NATS_PATTERNS.USER.EXPORT_ORG_DATA, client: this.userClient },
      { key: 'project', pattern: NATS_PATTERNS.PROJECT.EXPORT_ORG_DATA, client: this.projectClient },
      { key: 'task', pattern: NATS_PATTERNS.TASK.EXPORT_ORG_DATA, client: this.taskClient },
      { key: 'time', pattern: NATS_PATTERNS.TIME.EXPORT_ORG_DATA, client: this.timeClient },
      { key: 'agent', pattern: NATS_PATTERNS.AGENT.EXPORT_ORG_DATA, client: this.agentClient },
      { key: 'screenshot', pattern: NATS_PATTERNS.SCREENSHOT.EXPORT_ORG_DATA, client: this.screenshotClient },
      { key: 'report', pattern: NATS_PATTERNS.REPORT.EXPORT_ORG_DATA, client: this.reportClient },
      { key: 'notif', pattern: NATS_PATTERNS.NOTIF.EXPORT_ORG_DATA, client: this.notifClient },
      { key: 'admin', pattern: NATS_PATTERNS.ADMIN.EXPORT_ORG_DATA, client: this.adminClient },
      { key: 'comm', pattern: NATS_PATTERNS.COMM.EXPORT_ORG_DATA, client: this.commClient },
      { key: 'notion', pattern: NATS_PATTERNS.NOTION.EXPORT_ORG_DATA, client: this.notionClient },
      { key: 'support', pattern: NATS_PATTERNS.SUPPORT.EXPORT_ORG_DATA, client: this.supportClient },
      { key: 'meeting', pattern: NATS_PATTERNS.MEETING.EXPORT_ORG_DATA, client: this.meetingClient },
      { key: 'billing', pattern: NATS_PATTERNS.BILLING.EXPORT_ORG_DATA, client: this.billingClient },
      { key: 'auth', pattern: NATS_PATTERNS.AUTH.EXPORT_ORG_DATA, client: this.authClient },
    ];
  }

  async requestExport(orgId: string, userId: string): Promise<ComplianceJob> {
    const job = await this.jobRepo.save(
      this.jobRepo.create({
        orgId,
        requestedByUserId: userId,
        type: 'export',
        status: 'queued',
      }),
    );
    void this.runExport(job.id, orgId);
    return job;
  }

  private static readonly EXPORT_LINK_TTL_SEC = 60 * 60;

  async runExport(jobId: string, orgId: string): Promise<void> {
    const job = await this.jobRepo.findOne({ where: { id: jobId, orgId } });
    if (!job) {
      this.logger.error(`Export job ${jobId} not found for org ${orgId}`);
      return;
    }

    await this.jobRepo.update(jobId, { status: 'processing' });
    try {
      const results = await Promise.all(
        this.exportSources().map(async ({ key, pattern, client }) => {
          const data = await firstValueFrom(
            client.send(pattern, { orgId, callerService: 'compliance-svc' }),
          ).catch((err: unknown) => {
            const message = err instanceof Error ? err.message : 'export failed';
            this.logger.warn(`Export ${key} for org ${orgId} failed: ${message}`);
            return { error: message };
          });
          return [key, data] as const;
        }),
      );

      const exportedAt = new Date().toISOString();
      const zipBuffer = await buildGdprExportZip(results, exportedAt);

      const bucket =
        this.config.get<string>('COMPLIANCE_EXPORT_BUCKET') ??
        resolveS3Config(this.config, 'rwptms-exports').bucket;
      const key = `exports/${orgId}/${jobId}/bundle.zip`;
      await this.s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: zipBuffer,
          ContentType: 'application/zip',
        }),
      );
      const downloadUrl = await getSignedUrl(
        this.s3 as unknown as Parameters<typeof getSignedUrl>[0],
        new GetObjectCommand({ Bucket: bucket, Key: key }) as unknown as Parameters<
          typeof getSignedUrl
        >[1],
        { expiresIn: ExportOrchestratorService.EXPORT_LINK_TTL_SEC },
      );

      await this.jobRepo.update(jobId, {
        status: 'ready',
        completedAt: new Date(),
        result: {
          message: 'GDPR export ready',
          downloadUrl,
          objectKey: key,
          bucket,
          exportedAt,
          sources: results.map(([k]) => k),
          format: 'zip',
        },
      });

      await this.notifyExportReady(job, downloadUrl).catch((err: unknown) => {
        const message = err instanceof Error ? err.message : 'export email failed';
        this.logger.warn(`Export job ${jobId} ready but email failed: ${message}`);
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Export failed';
      this.logger.error(`Export job ${jobId} failed: ${message}`);
      await this.jobRepo.update(jobId, {
        status: 'failed',
        errorMessage: message,
      });
    }
  }

  async getJob(jobId: string, orgId: string): Promise<ComplianceJob | null> {
    return this.jobRepo.findOne({ where: { id: jobId, orgId } });
  }

  private async notifyExportReady(
    job: ComplianceJob,
    downloadUrl: string,
  ): Promise<void> {
    const user = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.GET_USER, {
        id: job.requestedByUserId,
        orgId: job.orgId,
      }),
    ).catch(() => null);
    const email =
      user && typeof user === 'object' && 'email' in user
        ? String((user as { email?: string }).email ?? '').trim()
        : '';
    if (!email) {
      this.logger.warn(
        `Skipping GDPR export email for job ${job.id}: requester email not found`,
      );
      return;
    }
    await firstValueFrom(
      this.notifClient.send(NATS_PATTERNS.NOTIF.SEND_GDPR_EXPORT_READY, {
        email,
        downloadUrl,
        expiresInMinutes: Math.floor(
          ExportOrchestratorService.EXPORT_LINK_TTL_SEC / 60,
        ),
      }),
    );
  }
}
