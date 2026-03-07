import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { ReportExport } from '../entities';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DateTime } from 'luxon';

@Injectable()
export class ReportExportProcessor {
  private readonly s3: S3Client | null = null;
  private readonly bucket: string;
  private readonly exportsPrefix = 'exports/reports/';

  constructor(
    @InjectRepository(ReportExport) private readonly exportRepo: Repository<ReportExport>,
    private readonly config: ConfigService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {
    const endpoint = this.config.get<string>('S3_ENDPOINT') ?? this.config.get<string>('MINIO_ENDPOINT');
    const port = this.config.get<number>('MINIO_PORT') ?? 9000;
    const region = this.config.get<string>('AWS_REGION') ?? 'us-east-1';
    const accessKey = this.config.get<string>('MINIO_ACCESS_KEY') ?? '';
    const secretKey = this.config.get<string>('MINIO_SECRET_KEY') ?? '';
    this.bucket = this.config.get<string>('MINIO_BUCKET') ?? 'rwptms-screenshots';
    if (endpoint && accessKey && secretKey) {
      this.s3 = new S3Client({
        region,
        endpoint: `http://${endpoint}:${port}`,
        forcePathStyle: true,
        credentials: { accessKeyId: accessKey, secretAccessKey: secretKey },
      });
    }
  }

  async handleExportJob(payload: {
    exportId: string;
    userId: string;
    orgId: string;
    format: string;
    parameters?: Record<string, unknown>;
  }) {
    const rec = await this.exportRepo.findOne({ where: { id: payload.exportId } });
    if (!rec || rec.status !== 'pending') return;
    await this.exportRepo.update(payload.exportId, { status: 'generating' });
    try {
      const format = payload.format === 'csv' ? 'csv' : 'pdf';
      const content = format === 'csv'
        ? 'date,userId,totalWorkSecs,productivityPct\n'
        : '%PDF-1.4 placeholder\n';
      const key = `${this.exportsPrefix}${payload.exportId}.${format === 'pdf' ? 'pdf' : 'csv.gz'}`;
      if (this.s3) {
        await this.s3.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: key,
            Body: Buffer.from(content, 'utf-8'),
            ContentType: format === 'pdf' ? 'application/pdf' : 'application/gzip',
          }),
        );
      }
      const expiresAt = DateTime.now().plus({ hours: 24 }).toJSDate();
      await this.exportRepo.update(payload.exportId, {
        status: 'ready',
        filePath: key,
        fileSize: String(Buffer.byteLength(content, 'utf-8')),
        generatedAt: new Date(),
        expiresAt,
      });
      this.eventClient.emit('report.export_ready', {
        userId: payload.userId,
        exportId: payload.exportId,
      });
    } catch {
      await this.exportRepo.update(payload.exportId, { status: 'failed' });
    }
  }
}
