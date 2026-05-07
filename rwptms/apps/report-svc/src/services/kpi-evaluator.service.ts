import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { KpiThreshold, KpiAlert } from '../entities';
import type { ProductivityReport } from '../entities/productivity-report.entity';
import type { KpiAlertSeverity } from '../entities/kpi-alert.entity';

@Injectable()
export class KpiEvaluatorService {
  constructor(
    @InjectRepository(KpiThreshold)
    private readonly thresholdRepo: Repository<KpiThreshold>,
    @InjectRepository(KpiAlert)
    private readonly alertRepo: Repository<KpiAlert>,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  private triggerWhenLow(metricName: string): boolean {
    return new Set([
      'productivity_pct',
      'attendance_compliance_pct',
      'policy_adjusted_productivity_score',
      'focus_ratio_pct',
    ]).has(metricName);
  }

  async evaluateKpiThresholds(
    userId: string,
    orgId: string,
    report: ProductivityReport,
  ): Promise<void> {
    const thresholds = await this.thresholdRepo.find({
      where: { organizationId: orgId, isActive: true },
    });
    if (thresholds.length === 0) return;

    const totalWorkSecs = report.totalWorkSecs || 1;
    const attendanceStatus = String(report.attendanceStatus ?? '').toLowerCase();
    const attendanceExempt = ['leave', 'holiday', 'off_day'].includes(attendanceStatus);
    const isLowConfidence = String(report.scoreConfidence ?? '').toLowerCase() === 'low';
    const metricValues: Record<string, number> = {
      productivity_pct: parseFloat(String(report.productivityPct ?? 0)) || 0,
      policy_adjusted_productivity_score:
        parseFloat(String(report.policyAdjustedProductivityScore ?? 0)) || 0,
      idle_pct: (report.idleSecs / totalWorkSecs) * 100,
      focus_ratio_pct:
        (parseFloat(String(report.focusRatio ?? 0)) || 0) * 100,
      task_overdue_count: report.tasksOverdue ?? 0,
      distracting_app_pct:
        parseFloat(String(report.distractingAppPct ?? 0)) || 0,
      late_checkin_count: report.isLate ? 1 : 0,
      early_exit_count: report.leftEarly ? 1 : 0,
      net_overtime_secs: report.netOvertimeSecs ?? 0,
      attendance_compliance_pct: ['present', 'late'].includes(attendanceStatus)
        ? 100
        : attendanceExempt
          ? 100
          : 0,
    };

    for (const th of thresholds) {
      // Fairness: do not trigger productivity-related alerts on exempt days.
      if (
        attendanceExempt &&
        ['productivity_pct', 'policy_adjusted_productivity_score', 'focus_ratio_pct'].includes(
          th.metricName,
        )
      ) {
        continue;
      }
      // Fairness: avoid noisy productivity alerts for low-confidence days; still allow attendance alerts.
      if (
        isLowConfidence &&
        ['productivity_pct', 'policy_adjusted_productivity_score', 'focus_ratio_pct'].includes(
          th.metricName,
        )
      ) {
        continue;
      }
      const value = metricValues[th.metricName];
      if (value === undefined) continue;
      const critical =
        th.criticalThreshold != null
          ? parseFloat(String(th.criticalThreshold))
          : null;
      const warning =
        th.warningThreshold != null
          ? parseFloat(String(th.warningThreshold))
          : null;
      let severity: KpiAlertSeverity | null = null;
      if (this.triggerWhenLow(th.metricName)) {
        if (critical != null && value <= critical) severity = 'critical';
        else if (warning != null && value <= warning) severity = 'warning';
      } else {
        if (critical != null && value >= critical) severity = 'critical';
        else if (warning != null && value >= warning) severity = 'warning';
      }
      if (severity == null) continue;
      const thresholdValue =
        severity === 'critical' ? critical : severity === 'warning' ? warning : null;

      const alert = await this.alertRepo.save(
        this.alertRepo.create({
          organizationId: orgId,
          userId,
          thresholdId: th.id,
          metricName: th.metricName,
          metricValue: String(value),
          severity,
          triggeredAt: new Date(),
          isResolved: false,
        }),
      );
      const requiresHumanReview = Boolean(report.requiresHumanReview);
      this.emit('kpi.alert_triggered', {
        orgId,
        organizationId: orgId,
        userId,
        alertId: alert.id,
        metricName: th.metricName,
        severity,
        metricValue: value,
        value,
        threshold: thresholdValue,
        scoreConfidence: report.scoreConfidence ?? 'medium',
        requiresHumanReview,
        autoActionAllowed: false,
      });
      this.emit('kpi.alert', {
        orgId,
        organizationId: orgId,
        userId,
        alertId: alert.id,
        metricName: th.metricName,
        severity,
        metricValue: value,
        value,
        threshold: thresholdValue,
        scoreConfidence: report.scoreConfidence ?? 'medium',
        requiresHumanReview,
        autoActionAllowed: false,
      });
      if (requiresHumanReview) {
        this.emit('kpi.human_review_required', {
          orgId,
          userId,
          reportId: report.id,
          metricName: th.metricName,
          severity,
          scoreConfidence: report.scoreConfidence ?? 'medium',
          reasons: report.confidenceReasons ?? [],
        });
      }
    }
  }
}
