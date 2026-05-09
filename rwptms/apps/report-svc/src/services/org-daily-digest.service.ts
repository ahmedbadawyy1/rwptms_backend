import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'node:crypto';
import { NATS_PATTERNS, resolveS3Config } from '@rwptms/shared';
import { ProductivityExportDataService } from './productivity-export-data.service';
import { buildTaskioProductivityPdf } from './taskio-productivity-pdf';

export type OrgDailyDigestOutcome =
  | { emitted: true; recipients: number; pdfAttached: boolean }
  | {
      emitted: false;
      reason:
        | 'feature_flag_disabled'
        | 'already_emitted'
        | 'no_recipients'
        | 'no_data';
      recipients: number;
    };

/**
 * Owns the per-org daily digest pipeline (build bundle → render PDF → upload
 * to S3 → emit `report.org_daily_digest_ready` for notif-svc to email
 * managers/admins).
 *
 * Used by:
 *   - the 23:50 UTC nightly cron in {@link ReportSvcCron}
 *   - the admin-only manual trigger endpoint
 *     (`POST /v1/reports/admin/trigger-org-daily-digest`)
 *
 * NOTE on transport size: the PDF is uploaded to S3 and only a small
 * pre-signed URL is included on the NATS event. NATS messages have a default
 * `max_payload` of 1 MB; embedding the base64-encoded PDF directly would
 * silently overflow once the org grows. notif-svc fetches the PDF from the
 * URL just-in-time when emailing.
 *
 * In-memory dedupe (`orgId:date`) prevents accidental double-sends when the
 * cron is invoked twice in the same day (process restarts, etc.). The manual
 * trigger always passes `force: true` so admins can re-run after a fix.
 */
@Injectable()
export class OrgDailyDigestService {
  private readonly logger = new Logger(OrgDailyDigestService.name);
  private readonly digestSentByOrgDate = new Set<string>();
  private readonly s3: S3Client | null = null;
  private readonly s3Presign: S3Client | null = null;
  private readonly bucket: string;
  /**
   * Pre-signed URLs are read by notif-svc, which runs inside the Docker
   * network and therefore should reach the *internal* S3/MinIO endpoint.
   * 12h is plenty for the digest workflow (cron fires once per night).
   */
  private readonly presignTtlSec = 12 * 3600;

  constructor(
    private readonly config: ConfigService,
    private readonly productivityExportData: ProductivityExportDataService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {
    // Use the same bucket as the rest of report-svc (export downloads, etc.).
    // Digest PDFs live under the `org-daily-digest/` prefix to keep listings
    // tidy without requiring a separate bucket.
    const resolvedS3 = resolveS3Config(this.config);
    this.bucket = resolvedS3.bucket;
    try {
      this.s3 = new S3Client(resolvedS3.clientConfig);
      this.s3Presign = new S3Client(resolvedS3.clientConfig);
      this.logger.log(
        `S3 ready bucket=${this.bucket} endpoint=${resolvedS3.clientConfig.endpoint ?? '(default-aws)'}`,
      );
    } catch (err) {
      this.logger.warn(
        `S3 client init failed; digest will emit without PDF attachment: ${(err as Error)?.message ?? 'unknown'}`,
      );
    }
  }

  async emit(
    orgId: string,
    dateStr: string,
    opts: { force?: boolean } = {},
  ): Promise<OrgDailyDigestOutcome> {
    const force = opts.force === true;

    const enabled =
      String(
        this.config.get('DAILY_DIGEST_EMAILS_ENABLED') ?? 'true',
      ).toLowerCase() !== 'false';
    if (!enabled) {
      return {
        emitted: false,
        reason: 'feature_flag_disabled',
        recipients: 0,
      };
    }

    const dedupeKey = `${orgId}:${dateStr}`;
    if (!force && this.digestSentByOrgDate.has(dedupeKey)) {
      return { emitted: false, reason: 'already_emitted', recipients: 0 };
    }
    this.digestSentByOrgDate.add(dedupeKey);
    if (this.digestSentByOrgDate.size > 5000) {
      this.digestSentByOrgDate.clear();
      this.digestSentByOrgDate.add(dedupeKey);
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
    )) as { recipients?: { id: string; role: string }[] };
    const recipients = recipientsRes?.recipients ?? [];
    if (recipients.length === 0) {
      return { emitted: false, reason: 'no_recipients', recipients: 0 };
    }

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
      return {
        emitted: false,
        reason: 'no_data',
        recipients: recipients.length,
      };
    }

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

    let pdfUrl: string | null = null;
    let pdfKey: string | null = null;
    let pdfSize = 0;
    try {
      const pdfBuf = await buildTaskioProductivityPdf(bundle);
      pdfSize = pdfBuf.byteLength;
      ({ key: pdfKey, url: pdfUrl } = await this.uploadPdfToS3(
        pdfBuf,
        orgId,
        dateStr,
      ));
    } catch (err) {
      this.logger.warn(
        `pdf upload failed for org=${orgId} date=${dateStr}: ${(err as Error)?.message ?? 'unknown'}`,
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
      pdfUrl,
      pdfKey,
      pdfSize,
    });

    return {
      emitted: true,
      recipients: recipients.length,
      pdfAttached: pdfUrl !== null,
    };
  }

  /**
   * Upload the rendered PDF to S3/MinIO and return both the storage key (for
   * lifecycle/audit) and a pre-signed GET URL valid for {@link presignTtlSec}.
   * If S3 isn't configured (`s3 == null`), throw — the caller treats it as a
   * "no PDF attached" outcome and the digest still emits without an attachment.
   */
  private async uploadPdfToS3(
    body: Buffer,
    orgId: string,
    dateStr: string,
  ): Promise<{ key: string; url: string }> {
    if (!this.s3) {
      throw new Error('S3 client not configured');
    }
    const key = `org-daily-digest/${orgId}/${dateStr}/${randomUUID()}.pdf`;
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: 'application/pdf',
      }),
    );
    const presignClient = this.s3Presign ?? this.s3;
    const getObject = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentType: 'application/pdf',
      ResponseContentDisposition: `attachment; filename="team-report-${dateStr}.pdf"`,
    });
    const url = await (
      getSignedUrl as unknown as (
        client: S3Client,
        command: typeof getObject,
        opts: { expiresIn: number },
      ) => Promise<string>
    )(presignClient, getObject, { expiresIn: this.presignTtlSec });
    return { key, url };
  }
}
