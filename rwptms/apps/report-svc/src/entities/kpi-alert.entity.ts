import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const KPI_ALERT_SEVERITY = ['warning', 'critical'] as const;
export type KpiAlertSeverity = (typeof KPI_ALERT_SEVERITY)[number];

@Entity('kpi_alerts')
@Index(['organizationId', 'triggeredAt'])
export class KpiAlert {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'threshold_id', type: 'uuid' })
  thresholdId!: string;

  @Column({ name: 'metric_name', type: 'varchar', length: 100 })
  metricName!: string;

  @Column({ name: 'metric_value', type: 'decimal', precision: 12, scale: 4 })
  metricValue!: string;

  @Column({ type: 'varchar', length: 20 })
  severity!: KpiAlertSeverity;

  @Column({ name: 'triggered_at', type: 'timestamptz' })
  triggeredAt!: Date;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt!: Date | null;

  @Column({ name: 'is_resolved', type: 'boolean', default: false })
  isResolved!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
