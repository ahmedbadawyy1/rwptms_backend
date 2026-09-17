import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const TIMESHEET_ENTRY_SOURCES = ['worklog', 'manual', 'timer'] as const;
export type TimesheetEntrySource = (typeof TIMESHEET_ENTRY_SOURCES)[number];

@Entity('timesheet_entries')
@Index(['periodId', 'workDate'])
@Index(['organizationId', 'periodId'])
export class TimesheetEntry {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'period_id', type: 'uuid' })
  periodId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'issue_id', type: 'uuid', nullable: true })
  issueId!: string | null;

  @Column({ name: 'project_id', type: 'uuid', nullable: true })
  projectId!: string | null;

  @Column({ name: 'work_date', type: 'date' })
  workDate!: string;

  @Column({ type: 'int', default: 0 })
  seconds!: number;

  @Column({ type: 'varchar', length: 20, default: 'worklog' })
  source!: TimesheetEntrySource | string;

  @Column({ type: 'text', nullable: true })
  note!: string | null;

  @Column({ type: 'boolean', default: true })
  billable!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
