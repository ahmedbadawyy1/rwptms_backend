import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('worklog_period_locks')
@Index(['organizationId', 'userId', 'fromDate', 'toDate'])
@Index(['organizationId', 'timesheetPeriodId'], { unique: true })
export class WorklogPeriodLock {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'from_date', type: 'date' })
  fromDate!: string;

  @Column({ name: 'to_date', type: 'date' })
  toDate!: string;

  @Column({ name: 'timesheet_period_id', type: 'uuid' })
  timesheetPeriodId!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
