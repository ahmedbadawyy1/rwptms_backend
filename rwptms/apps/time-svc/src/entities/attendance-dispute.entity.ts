import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const ATTENDANCE_DISPUTE_STATUS = [
  'pending',
  'under_review',
  'approved',
  'rejected',
] as const;
export type AttendanceDisputeStatus =
  (typeof ATTENDANCE_DISPUTE_STATUS)[number];

@Entity('attendance_disputes')
@Index(['organizationId', 'userId', 'status'])
export class AttendanceDispute {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'work_session_id', type: 'uuid', nullable: true })
  workSessionId!: string | null;

  @Column({ type: 'date' })
  date!: string;

  @Column({ type: 'varchar', length: 60 })
  category!: string;

  @Column({ type: 'text' })
  reason!: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: AttendanceDisputeStatus;

  @Column({ name: 'manager_note', type: 'text', nullable: true })
  managerNote!: string | null;

  @Column({ name: 'reviewed_by', type: 'uuid', nullable: true })
  reviewedBy!: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
