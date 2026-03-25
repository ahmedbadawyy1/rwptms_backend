import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ProductivityReport, AppUsageSummary } from '../entities';
import type { ReportPeriod } from '../entities/productivity-report.entity';

@Injectable()
export class ReportGeneratorService {
  constructor(
    @InjectRepository(ProductivityReport)
    private readonly reportRepo: Repository<ProductivityReport>,
    @InjectRepository(AppUsageSummary)
    private readonly usageRepo: Repository<AppUsageSummary>,
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
  ) {}

  computeProductivityPct(activeSecs: number, idleSecs: number): number | null {
    const total = activeSecs + idleSecs;
    if (total <= 0) return null;
    return (activeSecs / total) * 100;
  }

  computeTaskEfficiency(
    estimatedHours: number,
    actualHours: number,
  ): number | null {
    if (actualHours <= 0) return null;
    return (estimatedHours / actualHours) * 100;
  }

  async generateDailyReport(
    userId: string,
    orgId: string,
    date: string,
  ): Promise<ProductivityReport> {
    const from = date;
    const to = date;

    const [sessionsRes, appUsage, taskStats, classifications] =
      await Promise.all([
        firstValueFrom(
          this.timeClient
            .send(NATS_PATTERNS.TIME.GET_SESSIONS, {
              userId,
              orgId,
              from,
              to,
              limit: 50,
            })
            .pipe(
              timeout(10000),
              catchError(() => of({ data: [] })),
            ),
        ),
        firstValueFrom(
          this.agentClient
            .send(NATS_PATTERNS.AGENT.GET_APP_USAGE, {
              userId,
              orgId,
              startDate: `${date}T00:00:00.000Z`,
              endDate: `${date}T23:59:59.999Z`,
            })
            .pipe(
              timeout(10000),
              catchError(() => of([])),
            ),
        ) as Promise<{ appName: string; totalSecs: number }[]>,
        firstValueFrom(
          this.taskClient
            .send(NATS_PATTERNS.TASK.GET_STATS_FOR_USER, {
              userId,
              orgId,
              startDate: date,
              endDate: date,
            })
            .pipe(
              timeout(10000),
              catchError(() =>
                of({
                  tasksStarted: 0,
                  tasksCompleted: 0,
                  tasksOverdue: 0,
                  estimatedHours: 0,
                  actualHours: 0,
                }),
              ),
            ),
        ) as Promise<{
          tasksStarted: number;
          tasksCompleted: number;
          tasksOverdue: number;
          estimatedHours: number;
          actualHours: number;
        }>,
        firstValueFrom(
          this.agentClient
            .send(NATS_PATTERNS.AGENT.LIST_CLASSIFICATIONS, { userId, orgId })
            .pipe(
              timeout(5000),
              catchError(() => of([])),
            ),
        ) as Promise<{ appName: string; category: string }[]>,
      ]);

    const sessions =
      (
        sessionsRes as {
          data?: Array<{
            totalSecs?: number;
            activeSecs?: number;
            idleSecs?: number;
            productivityPct?: string;
          }>;
        }
      ).data ?? [];
    let totalWorkSecs = 0;
    let activeSecs = 0;
    let idleSecs = 0;
    let productivityPct: string | null = null;
    for (const s of sessions) {
      const ts = s.totalSecs ?? 0;
      const as = s.activeSecs ?? 0;
      const is_ = s.idleSecs ?? 0;
      totalWorkSecs += ts;
      activeSecs += as;
      idleSecs += is_;
      if (s.productivityPct != null)
        productivityPct = String(s.productivityPct);
    }
    if (productivityPct == null) {
      const pct = this.computeProductivityPct(activeSecs, idleSecs);
      productivityPct = pct != null ? String(pct) : null;
    }

    const catMap = new Map<string, string>();
    for (const c of Array.isArray(classifications) ? classifications : []) {
      catMap.set(c.appName, c.category ?? 'uncategorized');
    }
    const productiveCategories = new Set(['productive']);
    const distractingCategories = new Set(['unproductive']);
    let productiveSecs = 0;
    let distractingSecs = 0;
    let topApp: string | null = null;
    let topSecs = 0;
    for (const u of appUsage) {
      if (u.totalSecs > topSecs) {
        topSecs = u.totalSecs;
        topApp = u.appName;
      }
      const cat = catMap.get(u.appName) ?? 'uncategorized';
      if (productiveCategories.has(cat)) productiveSecs += u.totalSecs;
      if (distractingCategories.has(cat)) distractingSecs += u.totalSecs;
    }
    const totalAppSecs = appUsage.reduce((sum, u) => sum + u.totalSecs, 0);
    const productiveAppPct =
      totalAppSecs > 0 ? (productiveSecs / totalAppSecs) * 100 : null;
    const distractingAppPct =
      totalAppSecs > 0 ? (distractingSecs / totalAppSecs) * 100 : null;

    const estHours = taskStats.estimatedHours ?? 0;
    const actHours = taskStats.actualHours ?? 0;
    const efficiencyPct = this.computeTaskEfficiency(estHours, actHours);

    const generatedAt = new Date();
    const report = await this.reportRepo.save(
      this.reportRepo.create({
        userId,
        organizationId: orgId,
        reportDate: date,
        period: 'day' as ReportPeriod,
        totalWorkSecs,
        activeSecs,
        idleSecs,
        productivityPct,
        tasksStarted: taskStats.tasksStarted ?? 0,
        tasksCompleted: taskStats.tasksCompleted ?? 0,
        tasksOverdue: taskStats.tasksOverdue ?? 0,
        estimatedHours: String(estHours),
        actualHours: String(actHours),
        efficiencyPct: efficiencyPct != null ? String(efficiencyPct) : null,
        topApp,
        productiveAppPct:
          productiveAppPct != null ? String(productiveAppPct) : null,
        distractingAppPct:
          distractingAppPct != null ? String(distractingAppPct) : null,
        generatedAt,
      }),
    );

    const daySecs = 24 * 3600;
    for (const u of appUsage) {
      const pctOfDay =
        totalWorkSecs > 0
          ? (u.totalSecs / totalWorkSecs) * 100
          : (u.totalSecs / daySecs) * 100;
      await this.usageRepo.save(
        this.usageRepo.create({
          userId,
          reportDate: date,
          appName: u.appName,
          appCategory: catMap.get(u.appName) ?? null,
          totalSecs: u.totalSecs,
          pctOfDay: String(pctOfDay),
          generatedAt,
        }),
      );
    }

    return report;
  }
}
