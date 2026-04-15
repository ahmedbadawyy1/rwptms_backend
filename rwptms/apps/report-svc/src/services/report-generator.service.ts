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

  private clamp01(value: number | null): number | null {
    if (value == null || !Number.isFinite(value)) return null;
    return Math.max(0, Math.min(1, value));
  }

  private computeWeightedProductivity(input: {
    activeRatio: number | null;
    focusRatio: number | null;
    taskEfficiency: number | null;
    idlePenalty: number | null;
  }): number | null {
    const activeRatio = this.clamp01(input.activeRatio);
    const focusRatio = this.clamp01(input.focusRatio);
    const taskEfficiency = this.clamp01(input.taskEfficiency);
    const idlePenalty = this.clamp01(input.idlePenalty);
    if (
      activeRatio == null &&
      focusRatio == null &&
      taskEfficiency == null &&
      idlePenalty == null
    ) {
      return null;
    }
    const maxIdlePenalty = idlePenalty != null ? Math.min(idlePenalty, 0.4) : null;
    const availableWeights: Array<{ w: number; v: number | null }> = [
      { w: 0.35, v: activeRatio },
      { w: 0.25, v: focusRatio },
      { w: 0.25, v: taskEfficiency },
      { w: 0.15, v: maxIdlePenalty != null ? 1 - maxIdlePenalty : null },
    ];
    const weightSum = availableWeights
      .filter((x) => x.v != null)
      .reduce((sum, x) => sum + x.w, 0);
    if (weightSum <= 0) return null;
    const normalized =
      availableWeights
        .filter((x) => x.v != null)
        .reduce((sum, x) => sum + x.w * (x.v ?? 0), 0) / weightSum;
    const score = Math.max(0, Math.min(100, normalized * 100));
    return Math.round(score * 100) / 100;
  }

  async generateDailyReport(
    userId: string,
    orgId: string,
    date: string,
  ): Promise<ProductivityReport> {
    const [complianceSummary, appUsage, taskStats] = await Promise.all([
      firstValueFrom(
        this.timeClient
          .send(NATS_PATTERNS.TIME.GET_COMPLIANCE_SUMMARY, {
            userId,
            orgId,
            date,
          })
          .pipe(
            timeout(10000),
            catchError(() =>
              of({
                totalSecs: 0,
                activeSecs: 0,
                idleSecs: 0,
                effectiveWorkSecs: 0,
                effectiveActiveSecs: 0,
                effectiveIdleSecs: 0,
                expectedShiftSecs: 0,
                overtimeSecs: 0,
                netOvertimeSecs: 0,
                attendanceStatus: 'present',
                isLate: false,
                leftEarly: false,
                leave: null,
                holiday: null,
                productivityPct: null as number | null,
                policyAdjustedProductivityPct: null as number | null,
              }),
            ),
          ),
      ) as Promise<{
        totalSecs: number;
        activeSecs: number;
        idleSecs: number;
        effectiveWorkSecs: number;
        effectiveActiveSecs: number;
        effectiveIdleSecs: number;
        expectedShiftSecs: number;
        overtimeSecs: number;
        netOvertimeSecs: number;
        attendanceStatus: string;
        isLate: boolean;
        leftEarly: boolean;
        leave?: { type?: string } | null;
        holiday?: { name?: string } | null;
        productivityPct?: number | null;
        policyAdjustedProductivityPct?: number | null;
        workModePolicy?: {
          id?: string | null;
          mode?: 'office' | 'remote' | 'hybrid';
          strictLocation?: boolean;
          strictTracking?: boolean;
        } | null;
        locationPolicy?: {
          id?: string | null;
          enforceOnCheckin?: boolean;
          enforceOnCheckout?: boolean;
          allowedRadiusKm?: number | null;
        } | null;
        confidenceHints?: {
          missingActivityData?: boolean;
          hadOfflineConflict?: boolean;
          incompleteSessionData?: boolean;
        };
      }>,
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
                completedStoryPoints: 0,
                expectedStoryPoints: 0,
              }),
            ),
          ),
      ) as Promise<{
        tasksStarted: number;
        tasksCompleted: number;
        tasksOverdue: number;
        estimatedHours: number;
        actualHours: number;
        completedStoryPoints: number;
        expectedStoryPoints: number;
      }>,
    ]);

    const totalWorkSecs = complianceSummary.totalSecs ?? 0;
    const activeSecs = complianceSummary.activeSecs ?? 0;
    const idleSecs = complianceSummary.idleSecs ?? 0;
    const effectiveWorkSecs = complianceSummary.effectiveWorkSecs ?? 0;
    const effectiveActiveSecs = complianceSummary.effectiveActiveSecs ?? 0;
    const effectiveIdleSecs = complianceSummary.effectiveIdleSecs ?? 0;
    const rawProductivityPct =
      complianceSummary.productivityPct ??
      this.computeProductivityPct(activeSecs, idleSecs);
    const policyAdjustedPct =
      complianceSummary.policyAdjustedProductivityPct ??
      this.computeProductivityPct(effectiveActiveSecs, effectiveIdleSecs);

    const uniqueAppNames = [
      ...new Set(
        (Array.isArray(appUsage) ? appUsage : []).map((u) => u.appName),
      ),
    ];
    const resolvedCats = (await firstValueFrom(
      this.agentClient
        .send(NATS_PATTERNS.AGENT.RESOLVE_APP_CATEGORIES, {
          orgId,
          appNames: uniqueAppNames,
        })
        .pipe(timeout(10000), catchError(() => of({}))),
    )) as Record<string, string>;
    const catMap = new Map<string, string>(
      Object.entries(resolvedCats ?? {}),
    );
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
    const focusSecs = productiveSecs;

    const estHours = taskStats.estimatedHours ?? 0;
    const actHours = taskStats.actualHours ?? 0;
    const efficiencyPct = this.computeTaskEfficiency(estHours, actHours);
    const completedStoryPoints = taskStats.completedStoryPoints ?? 0;
    const expectedStoryPoints = taskStats.expectedStoryPoints ?? 0;
    const activeRatio =
      effectiveWorkSecs > 0 ? effectiveActiveSecs / effectiveWorkSecs : null;
    const focusRatio =
      effectiveWorkSecs > 0 ? focusSecs / effectiveWorkSecs : null;
    const taskEfficiency =
      expectedStoryPoints > 0
        ? completedStoryPoints / expectedStoryPoints
        : taskStats.tasksStarted > 0
          ? (taskStats.tasksCompleted ?? 0) / taskStats.tasksStarted
          : null;
    const idlePenalty =
      effectiveWorkSecs > 0 ? effectiveIdleSecs / effectiveWorkSecs : null;
    const rawProductivityScore =
      rawProductivityPct != null ? Math.round(rawProductivityPct * 100) / 100 : null;
    let policyAdjustedProductivityScore = this.computeWeightedProductivity({
      activeRatio,
      focusRatio,
      taskEfficiency,
      idlePenalty,
    });
    const fairnessFlags: string[] = [];
    if (complianceSummary.holiday || complianceSummary.leave) {
      fairnessFlags.push('attendance_exempt_day');
      policyAdjustedProductivityScore = null;
    }
    if ((complianceSummary.attendanceStatus ?? '') === 'absent') {
      fairnessFlags.push('absent_day');
      policyAdjustedProductivityScore = null;
    }
    if ((idlePenalty ?? 0) > 0.4) {
      fairnessFlags.push('idle_penalty_clamped');
    }
    if (
      policyAdjustedProductivityScore != null &&
      policyAdjustedProductivityScore < 10 &&
      (activeSecs > 0 || completedStoryPoints > 0)
    ) {
      fairnessFlags.push('score_floor_guardrail_applied');
      policyAdjustedProductivityScore = 10;
    }
    const confidenceReasons: string[] = [];
    if (complianceSummary.confidenceHints?.missingActivityData) {
      confidenceReasons.push('missing_activity_data');
    }
    if (complianceSummary.confidenceHints?.incompleteSessionData) {
      confidenceReasons.push('incomplete_session_data');
    }
    if (complianceSummary.confidenceHints?.hadOfflineConflict) {
      confidenceReasons.push('offline_sync_conflict');
    }
    const confidenceScore =
      1 -
      (confidenceReasons.includes('missing_activity_data') ? 0.4 : 0) -
      (confidenceReasons.includes('incomplete_session_data') ? 0.3 : 0) -
      (confidenceReasons.includes('offline_sync_conflict') ? 0.3 : 0);
    const scoreConfidence: 'low' | 'medium' | 'high' =
      confidenceScore >= 0.75 ? 'high' : confidenceScore >= 0.45 ? 'medium' : 'low';
    const requiresHumanReview =
      scoreConfidence === 'low' ||
      confidenceReasons.includes('offline_sync_conflict') ||
      fairnessFlags.includes('absent_day');
    const policySnapshot = {
      scoringWeights: {
        activeRatio: 0.35,
        focusRatio: 0.25,
        taskEfficiency: 0.25,
        idlePenaltyInverse: 0.15,
      },
      workModePolicy: complianceSummary.workModePolicy ?? null,
      locationPolicy: complianceSummary.locationPolicy ?? null,
      attendanceStatus: complianceSummary.attendanceStatus ?? 'present',
      expectedShiftSecs: complianceSummary.expectedShiftSecs ?? 0,
      date,
    };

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
        effectiveWorkSecs,
        focusSecs,
        expectedShiftSecs: complianceSummary.expectedShiftSecs ?? 0,
        overtimeSecs: complianceSummary.overtimeSecs ?? 0,
        netOvertimeSecs: complianceSummary.netOvertimeSecs ?? 0,
        productivityPct:
          rawProductivityPct != null ? String(rawProductivityPct) : null,
        rawProductivityScore:
          rawProductivityScore != null ? String(rawProductivityScore) : null,
        policyAdjustedProductivityScore:
          policyAdjustedProductivityScore != null
            ? String(policyAdjustedProductivityScore)
            : policyAdjustedPct != null
              ? String(policyAdjustedPct)
              : null,
        activeRatio: activeRatio != null ? String(activeRatio) : null,
        focusRatio: focusRatio != null ? String(focusRatio) : null,
        taskEfficiencyRatio:
          taskEfficiency != null ? String(taskEfficiency) : null,
        idlePenalty: idlePenalty != null ? String(idlePenalty) : null,
        tasksStarted: taskStats.tasksStarted ?? 0,
        tasksCompleted: taskStats.tasksCompleted ?? 0,
        tasksOverdue: taskStats.tasksOverdue ?? 0,
        storyPointsCompleted: String(completedStoryPoints),
        expectedStoryPoints: String(expectedStoryPoints),
        estimatedHours: String(estHours),
        actualHours: String(actHours),
        efficiencyPct: efficiencyPct != null ? String(efficiencyPct) : null,
        topApp,
        productiveAppPct:
          productiveAppPct != null ? String(productiveAppPct) : null,
        distractingAppPct:
          distractingAppPct != null ? String(distractingAppPct) : null,
        attendanceStatus: complianceSummary.attendanceStatus ?? 'present',
        isLate: Boolean(complianceSummary.isLate),
        leftEarly: Boolean(complianceSummary.leftEarly),
        isHoliday: Boolean(complianceSummary.holiday),
        isOnLeave: Boolean(complianceSummary.leave),
        scoreConfidence,
        confidenceReasons,
        policySnapshot,
        fairnessFlags,
        requiresHumanReview,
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
