import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const REPORT_PERIOD_VALUES = ['day', 'week', 'month'] as const;
export type ReportPeriod = (typeof REPORT_PERIOD_VALUES)[number];

@Entity('productivity_reports')
@Index(['userId', 'reportDate'], { unique: true })
export class ProductivityReport {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'report_date', type: 'date' })
  reportDate!: string;

  @Column({ type: 'varchar', length: 20, default: 'day' })
  period!: ReportPeriod;

  @Column({ name: 'total_work_secs', type: 'int', default: 0 })
  totalWorkSecs!: number;

  @Column({ name: 'active_secs', type: 'int', default: 0 })
  activeSecs!: number;

  @Column({ name: 'idle_secs', type: 'int', default: 0 })
  idleSecs!: number;

  @Column({
    name: 'productivity_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  productivityPct!: string | null;

  @Column({ name: 'tasks_started', type: 'int', default: 0 })
  tasksStarted!: number;

  @Column({ name: 'tasks_completed', type: 'int', default: 0 })
  tasksCompleted!: number;

  @Column({ name: 'tasks_overdue', type: 'int', default: 0 })
  tasksOverdue!: number;

  @Column({
    name: 'estimated_hours',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  estimatedHours!: string;

  @Column({
    name: 'actual_hours',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  actualHours!: string;

  @Column({
    name: 'efficiency_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  efficiencyPct!: string | null;

  @Column({ name: 'top_app', type: 'varchar', length: 255, nullable: true })
  topApp!: string | null;

  @Column({
    name: 'productive_app_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  productiveAppPct!: string | null;

  @Column({
    name: 'distracting_app_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  distractingAppPct!: string | null;

  @Column({ name: 'generated_at', type: 'timestamptz' })
  generatedAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
