import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { WorkSessionBreak } from './work-session-break.entity';

export const WORK_SESSION_STATUS_VALUES = [
  'active',
  'on_break',
  'completed',
] as const;
export type WorkSessionStatus = (typeof WORK_SESSION_STATUS_VALUES)[number];

@Entity('work_sessions')
@Index(['userId', 'date'])
export class WorkSession {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id' })
  userId!: string;

  @Column({ name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: WorkSessionStatus;

  @Column({ name: 'checked_in_at', type: 'timestamptz' })
  checkedInAt!: Date;

  @Column({ name: 'checked_out_at', type: 'timestamptz', nullable: true })
  checkedOutAt!: Date | null;

  @Column({ name: 'effective_start_time', type: 'timestamptz', nullable: true })
  effectiveStartTime!: Date | null;

  @Column({ name: 'effective_end_time', type: 'timestamptz', nullable: true })
  effectiveEndTime!: Date | null;

  @Column({ name: 'total_secs', type: 'int', nullable: true })
  totalSecs!: number | null;

  @Column({ name: 'active_secs', type: 'int', nullable: true })
  activeSecs!: number | null;

  @Column({ name: 'idle_secs', type: 'int', nullable: true })
  idleSecs!: number | null;

  @Column({ name: 'effective_work_secs', type: 'int', nullable: true })
  effectiveWorkSecs!: number | null;

  @Column({ name: 'effective_active_secs', type: 'int', nullable: true })
  effectiveActiveSecs!: number | null;

  @Column({ name: 'effective_idle_secs', type: 'int', nullable: true })
  effectiveIdleSecs!: number | null;

  @Column({ name: 'overtime_seconds', type: 'int', nullable: true })
  overtimeSeconds!: number | null;

  @Column({ name: 'idle_overtime_seconds', type: 'int', nullable: true })
  idleOvertimeSeconds!: number | null;

  @Column({ name: 'net_overtime_seconds', type: 'int', nullable: true })
  netOvertimeSeconds!: number | null;

  @Column({
    name: 'productivity_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  productivityPct!: string | null;

  @Column({ type: 'date' })
  date!: string;

  @Column({ name: 'shift_id', type: 'uuid', nullable: true })
  shiftId!: string | null;

  @Column({ name: 'shift_name', type: 'varchar', length: 120, nullable: true })
  shiftName!: string | null;

  @Column({ name: 'shift_timezone', type: 'varchar', length: 64, nullable: true })
  shiftTimezone!: string | null;

  @Column({ name: 'shift_start_local', type: 'varchar', length: 5, nullable: true })
  shiftStartLocal!: string | null;

  @Column({ name: 'shift_end_local', type: 'varchar', length: 5, nullable: true })
  shiftEndLocal!: string | null;

  @Column({ name: 'expected_shift_secs', type: 'int', nullable: true })
  expectedShiftSecs!: number | null;

  @Column({ name: 'is_late', type: 'boolean', default: false })
  isLate!: boolean;

  @Column({ name: 'left_early', type: 'boolean', default: false })
  leftEarly!: boolean;

  @Column({ name: 'auto_checkout', type: 'boolean', default: false })
  autoCheckout!: boolean;

  @Column({ name: 'check_in_lat', type: 'decimal', precision: 10, scale: 7, nullable: true })
  checkInLat!: string | null;

  @Column({ name: 'check_in_lng', type: 'decimal', precision: 10, scale: 7, nullable: true })
  checkInLng!: string | null;

  @Column({ name: 'check_out_lat', type: 'decimal', precision: 10, scale: 7, nullable: true })
  checkOutLat!: string | null;

  @Column({ name: 'check_out_lng', type: 'decimal', precision: 10, scale: 7, nullable: true })
  checkOutLng!: string | null;

  @Column({
    name: 'location_validation_status',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  locationValidationStatus!: string | null;

  @Column({ name: 'location_override_by', type: 'uuid', nullable: true })
  locationOverrideBy!: string | null;

  @Column({ name: 'location_override_reason', type: 'text', nullable: true })
  locationOverrideReason!: string | null;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  @Column({
    name: 'agent_version',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  agentVersion!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @OneToMany(() => WorkSessionBreak, (b: WorkSessionBreak) => b.workSession)
  breaks!: WorkSessionBreak[];
}
