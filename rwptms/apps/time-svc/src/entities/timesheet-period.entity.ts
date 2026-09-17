import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const TIMESHEET_STATUSES = [
  'draft',
  'submitted',
  'approved',
  'rejected',
] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];

@Entity('timesheet_periods')
@Index(['organizationId', 'userId', 'status'])
@Index(['organizationId', 'userId', 'periodStart'], { unique: true })
export class TimesheetPeriod {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'period_start', type: 'date' })
  periodStart!: string;

  @Column({ name: 'period_end', type: 'date' })
  periodEnd!: string;

  @Column({ type: 'varchar', length: 20, default: 'draft' })
  status!: TimesheetStatus;

  @Column({ name: 'total_seconds', type: 'int', default: 0 })
  totalSeconds!: number;

  @Column({ name: 'billable_seconds', type: 'int', default: 0 })
  billableSeconds!: number;

  @Column({ name: 'overtime_seconds', type: 'int', default: 0 })
  overtimeSeconds!: number;

  @Column({ name: 'submitted_at', type: 'timestamptz', nullable: true })
  submittedAt!: Date | null;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @Column({ name: 'manager_note', type: 'text', nullable: true })
  managerNote!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
