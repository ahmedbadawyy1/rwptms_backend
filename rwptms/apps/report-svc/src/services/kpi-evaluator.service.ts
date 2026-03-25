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
    const metricValues: Record<string, number> = {
      productivity_pct: parseFloat(String(report.productivityPct ?? 0)) || 0,
      idle_pct: (report.idleSecs / totalWorkSecs) * 100,
      task_overdue_count: report.tasksOverdue ?? 0,
      distracting_app_pct:
        parseFloat(String(report.distractingAppPct ?? 0)) || 0,
    };

    for (const th of thresholds) {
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
      if (critical != null && value >= critical) severity = 'critical';
      else if (warning != null && value >= warning) severity = 'warning';
      if (severity == null) continue;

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
      this.emit('kpi.alert_triggered', {
        organizationId: orgId,
        userId,
        alertId: alert.id,
        metricName: th.metricName,
        severity,
        metricValue: value,
      });
      this.emit('kpi.alert', {
        organizationId: orgId,
        userId,
        alertId: alert.id,
        metricName: th.metricName,
        severity,
        metricValue: value,
      });
    }
  }
}
