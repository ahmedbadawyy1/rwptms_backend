import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const LEAVE_REQUEST_TYPES = [
  'vacation',
  'sick',
  'personal',
  'unpaid',
  'other',
] as const;
export type LeaveRequestType = (typeof LEAVE_REQUEST_TYPES)[number];

export const LEAVE_REQUEST_STATUS = [
  'pending',
  'approved',
  'rejected',
] as const;
export type LeaveRequestStatus = (typeof LEAVE_REQUEST_STATUS)[number];

@Entity('leave_requests')
@Index(['organizationId', 'userId', 'status'])
export class LeaveRequest {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'start_date', type: 'date' })
  startDate!: string;

  @Column({ name: 'end_date', type: 'date' })
  endDate!: string;

  @Column({ type: 'varchar', length: 20 })
  type!: LeaveRequestType;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: LeaveRequestStatus;

  @Column({
    name: 'daily_fraction',
    type: 'decimal',
    precision: 4,
    scale: 2,
    default: 1,
  })
  dailyFraction!: string;

  @Column({ type: 'text', nullable: true })
  reason!: string | null;

  /** Manager/admin note on review; employee `reason` is immutable after create. */
  @Column({ name: 'manager_note', type: 'text', nullable: true })
  managerNote!: string | null;

  @Column({ name: 'approved_by', type: 'uuid', nullable: true })
  approvedBy!: string | null;

  @Column({ name: 'approved_at', type: 'timestamptz', nullable: true })
  approvedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
