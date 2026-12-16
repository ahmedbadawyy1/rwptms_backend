import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('kpi_thresholds')
@Index('uq_kpi_thresholds_org_metric_active', ['organizationId', 'metricName'], {
  unique: true,
  where: '"is_active" = true',
})
export class KpiThreshold {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'metric_name', type: 'varchar', length: 100 })
  metricName!: string;

  @Column({
    name: 'warning_threshold',
    type: 'decimal',
    precision: 12,
    scale: 4,
    nullable: true,
  })
  warningThreshold!: string | null;

  @Column({
    name: 'critical_threshold',
    type: 'decimal',
    precision: 12,
    scale: 4,
    nullable: true,
  })
  criticalThreshold!: string | null;

  @Column({ name: 'alert_manager', type: 'boolean', default: true })
  alertManager!: boolean;

  @Column({ name: 'alert_employee', type: 'boolean', default: false })
  alertEmployee!: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
