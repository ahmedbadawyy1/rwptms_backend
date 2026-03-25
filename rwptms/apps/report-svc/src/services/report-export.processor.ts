import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { ReportExport } from '../entities';
import { ConfigService } from '@nestjs/config';
import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { DateTime } from 'luxon';

/** Escape ( ) \ for PDF text strings. */
function escapePdfString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

/** Build a minimal valid PDF (single page) so viewers can open it. */
function buildMinimalPdf(title: string, subtitle: string): Buffer {
  const NL = '\n';
  const parts: string[] = [];
  parts.push('%PDF-1.4' + NL);
  const startOffset = parts.join('').length;

  // 1: Catalog
  parts.push(
    '1 0 obj' + NL + '<< /Type /Catalog /Pages 2 0 R >>' + NL + 'endobj' + NL,
  );
  const o1 = startOffset;
  const o2 = parts.join('').length;
  // 2: Pages
  parts.push(
    '2 0 obj' +
      NL +
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' +
      NL +
      'endobj' +
      NL,
  );
  const o3 = parts.join('').length;
  // 3: Page (letter 612x792)
  parts.push(
    '3 0 obj' +
      NL +
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>' +
      NL +
      'endobj' +
      NL,
  );
  const o4 = parts.join('').length;
  // 4: Content stream - title and subtitle (escaped for PDF)
  const t = escapePdfString(title);
  const st = escapePdfString(subtitle);
  const streamBody = `BT /F1 18 Tf 72 700 Td (${t}) Tj ET BT /F1 12 Tf 72 670 Td (${st}) Tj ET`;
  parts.push(
    '4 0 obj' +
      NL +
      '<< /Length ' +
      Buffer.byteLength(streamBody, 'utf8') +
      ' >>' +
      NL +
      'stream' +
      NL +
      streamBody +
      NL +
      'endstream' +
      NL +
      'endobj' +
      NL,
  );
  const o5 = parts.join('').length;
  // 5: Font
  parts.push(
    '5 0 obj' +
      NL +
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>' +
      NL +
      'endobj' +
      NL,
  );
  const xrefStart = parts.join('').length;
  // xref
  parts.push('xref' + NL + '0 6' + NL);
  parts.push('0000000000 65535 f ' + NL);
  parts.push(String(o1).padStart(10, '0') + ' 00000 n ' + NL);
  parts.push(String(o2).padStart(10, '0') + ' 00000 n ' + NL);
  parts.push(String(o3).padStart(10, '0') + ' 00000 n ' + NL);
  parts.push(String(o4).padStart(10, '0') + ' 00000 n ' + NL);
  parts.push(String(o5).padStart(10, '0') + ' 00000 n ' + NL);
  parts.push(
    'trailer' +
      NL +
      '<< /Size 6 /Root 1 0 R >>' +
      NL +
      'startxref' +
      NL +
      String(xrefStart) +
      NL +
      '%%EOF' +
      NL,
  );
  return Buffer.from(parts.join(''), 'utf8');
}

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
  ) {
    const endpoint =
      this.config.get<string>('S3_ENDPOINT') ??
      this.config.get<string>('MINIO_ENDPOINT');
    const port = this.config.get<number>('MINIO_PORT') ?? 9000;
    const region = this.config.get<string>('AWS_REGION') ?? 'us-east-1';
    const accessKey = this.config.get<string>('MINIO_ACCESS_KEY') ?? '';
    const secretKey = this.config.get<string>('MINIO_SECRET_KEY') ?? '';
    this.bucket =
      this.config.get<string>('MINIO_BUCKET') ?? 'rwptms-screenshots';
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
      };
      const startDate = params.startDate ?? DateTime.now().toISODate() ?? '';
      const endDate = params.endDate ?? startDate;
      let body: Buffer;
      let contentType: string;
      const key = `${this.exportsPrefix}${payload.exportId}.${format === 'pdf' ? 'pdf' : 'csv'}`;
      if (format === 'csv') {
        body = Buffer.from(
          'date,userId,totalWorkSecs,productivityPct\n',
          'utf-8',
        );
        contentType = 'text/csv';
      } else {
        body = buildMinimalPdf(
          'Productivity Report',
          `Period: ${startDate} to ${endDate}. Generated ${DateTime.now().toFormat('yyyy-MM-dd HH:mm')}`,
        );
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
