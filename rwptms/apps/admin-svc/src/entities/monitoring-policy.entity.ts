import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('monitoring_policies')
@Check('screenshot_interval_mins >= 1 AND screenshot_interval_mins <= 60')
@Check('screenshot_retention_days >= 7 AND screenshot_retention_days <= 365')
@Check('idle_threshold_mins >= 1 AND idle_threshold_mins <= 30')
export class MonitoringPolicy {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid', unique: true })
  organizationId!: string;

  @Column({ name: 'screenshots_enabled', type: 'boolean', default: false })
  screenshotsEnabled!: boolean;

  @Column({ name: 'screenshot_interval_mins', type: 'int', default: 10 })
  screenshotIntervalMins!: number;

  @Column({ name: 'screenshot_retention_days', type: 'int', default: 30 })
  screenshotRetentionDays!: number;

  @Column({ name: 'idle_threshold_mins', type: 'int', default: 5 })
  idleThresholdMins!: number;

  @Column({ name: 'track_window_titles', type: 'boolean', default: true })
  trackWindowTitles!: boolean;

  @Column({ name: 'employees_can_view_own', type: 'boolean', default: true })
  employeesCanViewOwn!: boolean;

  @Column({ name: 'policy_version', type: 'int', default: 1 })
  policyVersion!: number;

  @Column({
    name: 'policy_acknowledged_at',
    type: 'timestamptz',
    nullable: true,
  })
  policyAcknowledgedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
