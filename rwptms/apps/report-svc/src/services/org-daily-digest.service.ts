import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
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
 * Owns the per-org daily digest pipeline (build bundle → render PDF → emit
 * `report.org_daily_digest_ready` for notif-svc to email managers/admins).
 *
 * Used by:
 *   - the 23:50 UTC nightly cron in {@link ReportSvcCron}
 *   - the admin-only manual trigger endpoint
 *     (`POST /v1/reports/admin/trigger-org-daily-digest`)
 *
 * In-memory dedupe (`orgId:date`) prevents accidental double-sends when the
 * cron is invoked twice in the same day (process restarts, etc.). The manual
 * trigger always passes `force: true` so admins can re-run after a fix.
 */
@Injectable()
export class OrgDailyDigestService {
  private readonly logger = new Logger(OrgDailyDigestService.name);
  private readonly digestSentByOrgDate = new Set<string>();

  constructor(
    private readonly config: ConfigService,
    private readonly productivityExportData: ProductivityExportDataService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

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

    return {
      emitted: true,
      recipients: recipients.length,
      pdfAttached: pdfBase64 !== null,
    };
  }
}
