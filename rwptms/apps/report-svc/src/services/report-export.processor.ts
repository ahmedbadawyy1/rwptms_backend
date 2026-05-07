import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { ReportExport } from '../entities';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DateTime } from 'luxon';
import { resolveS3Config } from '@rwptms/shared';
import { ProductivityExportDataService } from './productivity-export-data.service';

@Injectable()
export class ReportExportProcessor {
  private readonly s3: S3Client | null = null;
  private readonly bucket: string;
  private readonly exportsPrefix = 'exports/reports/';

  constructor(
    @InjectRepository(ReportExport)
    private readonly exportRepo: Repository<ReportExport>,
    private readonly config: ConfigService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    private readonly exportData: ProductivityExportDataService,
  ) {
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    this.s3 = new S3Client(resolvedS3.clientConfig);
  }

  async handleExportJob(payload: {
    exportId: string;
    userId: string;
    orgId: string;
    format: string;
    parameters?: Record<string, unknown>;
  }) {
    const rec = await this.exportRepo.findOne({
      where: { id: payload.exportId },
    });
    if (!rec || rec.status !== 'pending') return;
    await this.exportRepo.update(payload.exportId, { status: 'generating' });
    try {
      const format = payload.format === 'csv' ? 'csv' : 'pdf';
      const params = (payload.parameters ?? {}) as {
        startDate?: string;
        endDate?: string;
        orgId?: string;
        authRole?: string;
        targetUserId?: string;
        teamId?: string;
      };
      const orgId = String(params.orgId ?? payload.orgId ?? '').trim();
      const today = DateTime.now().toISODate() ?? '';
      const startDate =
        params.startDate?.trim() || today;
      const endDate = params.endDate?.trim() || startDate;

      const bundle =
        orgId.length > 0
          ? await this.exportData.loadBundle({
              callerUserId: payload.userId,
              orgId,
              startDate,
              endDate,
              authRole: params.authRole,
              targetUserId: params.targetUserId,
              teamId: params.teamId,
            })
          : {
              brand: 'taskio' as const,
              organizationId: orgId,
              period: { startDate, endDate },
              generatedAtUtc: new Date().toISOString(),
              scope: {
                mode: 'organization' as const,
                teamId: null,
                employeeUserId: null,
              },
              summary: {
                totalDailyRows: 0,
                uniqueEmployees: 0,
                averagePolicyScorePct: null,
                notes: [],
              },
              rows: [],
            };

      let body: Buffer;
      let contentType: string;
      const key = `${this.exportsPrefix}${payload.exportId}.${format === 'pdf' ? 'pdf' : 'csv'}`;

      if (format === 'csv') {
        body = this.exportData.bundleToCsv(bundle);
        contentType = 'text/csv; charset=utf-8';
      } else {
        body = await this.exportData.bundleToPdf(bundle);
        contentType = 'application/pdf';
      }

      if (this.s3) {
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
          }),
        );
      }
      const expiresAt = DateTime.now().plus({ hours: 24 }).toJSDate();
      await this.exportRepo.update(payload.exportId, {
        status: 'ready',
        filePath: key,
        fileSize: String(body.byteLength),
        generatedAt: new Date(),
        expiresAt,
      });
      this.eventClient.emit('report.export_ready', {
        userId: payload.userId,
        orgId: payload.orgId,
        exportId: payload.exportId,
      });
    } catch {
      await this.exportRepo.update(payload.exportId, { status: 'failed' });
    }
  }
}
