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

  @Column({ name: 'effective_work_secs', type: 'int', default: 0 })
  effectiveWorkSecs!: number;

  @Column({ name: 'focus_secs', type: 'int', default: 0 })
  focusSecs!: number;

  @Column({ name: 'expected_shift_secs', type: 'int', default: 0 })
  expectedShiftSecs!: number;

  @Column({ name: 'overtime_secs', type: 'int', default: 0 })
  overtimeSecs!: number;

  @Column({ name: 'net_overtime_secs', type: 'int', default: 0 })
  netOvertimeSecs!: number;

  @Column({
    name: 'productivity_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  productivityPct!: string | null;

  @Column({
    name: 'raw_productivity_score',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  rawProductivityScore!: string | null;

  @Column({
    name: 'policy_adjusted_productivity_score',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  policyAdjustedProductivityScore!: string | null;

  @Column({
    name: 'active_ratio',
    type: 'decimal',
    precision: 7,
    scale: 4,
    nullable: true,
  })
  activeRatio!: string | null;

  @Column({
    name: 'focus_ratio',
    type: 'decimal',
    precision: 7,
    scale: 4,
    nullable: true,
  })
  focusRatio!: string | null;

  @Column({
    name: 'task_efficiency_ratio',
    type: 'decimal',
    precision: 7,
    scale: 4,
    nullable: true,
  })
  taskEfficiencyRatio!: string | null;

  @Column({
    name: 'idle_penalty',
    type: 'decimal',
    precision: 7,
    scale: 4,
    nullable: true,
  })
  idlePenalty!: string | null;

  @Column({ name: 'tasks_started', type: 'int', default: 0 })
  tasksStarted!: number;

  @Column({ name: 'tasks_completed', type: 'int', default: 0 })
  tasksCompleted!: number;

  @Column({ name: 'tasks_overdue', type: 'int', default: 0 })
  tasksOverdue!: number;

  @Column({
    name: 'story_points_completed',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  storyPointsCompleted!: string;

  @Column({
    name: 'expected_story_points',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  expectedStoryPoints!: string;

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

  @Column({ name: 'attendance_status', type: 'varchar', length: 30, default: 'present' })
  attendanceStatus!: string;

  @Column({ name: 'is_late', type: 'boolean', default: false })
  isLate!: boolean;

  @Column({ name: 'left_early', type: 'boolean', default: false })
  leftEarly!: boolean;

  @Column({ name: 'is_holiday', type: 'boolean', default: false })
  isHoliday!: boolean;

  @Column({ name: 'is_on_leave', type: 'boolean', default: false })
  isOnLeave!: boolean;

  @Column({ name: 'score_confidence', type: 'varchar', length: 12, default: 'medium' })
  scoreConfidence!: 'low' | 'medium' | 'high';

  @Column({ name: 'confidence_reasons', type: 'jsonb', default: () => "'[]'::jsonb" })
  confidenceReasons!: string[];

  @Column({ name: 'policy_snapshot', type: 'jsonb', default: () => "'{}'::jsonb" })
  policySnapshot!: Record<string, unknown>;

  @Column({ name: 'fairness_flags', type: 'jsonb', default: () => "'[]'::jsonb" })
  fairnessFlags!: string[];

  @Column({ name: 'requires_human_review', type: 'boolean', default: false })
  requiresHumanReview!: boolean;

  @Column({ name: 'generated_at', type: 'timestamptz' })
  generatedAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
