import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('timesheet_policies')
@Index(['organizationId'], { unique: true })
export class TimesheetPolicy {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  /** ISO weekday: 1 = Monday (v1 locked). */
  @Column({ name: 'week_starts_on', type: 'smallint', default: 1 })
  weekStartsOn!: number;

  /** ISO weekday when timesheet is due (default Friday = 5). */
  @Column({ name: 'due_weekday', type: 'smallint', default: 5 })
  dueWeekday!: number;

  @Column({ name: 'reminder_hour_local', type: 'smallint', default: 10 })
  reminderHourLocal!: number;

  @Column({ name: 'rounding_minutes', type: 'smallint', default: 0 })
  roundingMinutes!: number;

  @Column({ name: 'require_comment_on_manual', type: 'boolean', default: false })
  requireCommentOnManual!: boolean;

  @Column({ name: 'allow_reopen', type: 'boolean', default: true })
  allowReopen!: boolean;

  @Column({
    name: 'overtime_threshold_seconds',
    type: 'int',
    nullable: true,
  })
  overtimeThresholdSeconds!: number | null;

  @Column({ name: 'last_reminder_date', type: 'date', nullable: true })
  lastReminderDate!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
