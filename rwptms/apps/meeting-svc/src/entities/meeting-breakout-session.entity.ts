import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const MEETING_BREAKOUT_STATUSES = [
  'draft',
  'open',
  'closing',
  'closed',
] as const;
export type MeetingBreakoutStatus = (typeof MEETING_BREAKOUT_STATUSES)[number];

export const MEETING_BREAKOUT_ASSIGNMENT_MODES = ['manual', 'auto'] as const;
export type MeetingBreakoutAssignmentMode =
  (typeof MEETING_BREAKOUT_ASSIGNMENT_MODES)[number];

@Entity('meeting_breakout_sessions')
@Index('idx_meeting_breakout_sessions_meeting', ['meetingId', 'createdAt'])
@Index('idx_meeting_breakout_sessions_open', ['meetingId', 'status'])
export class MeetingBreakoutSession {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status!: MeetingBreakoutStatus;

  @Column({ name: 'room_count', type: 'int' })
  roomCount!: number;

  @Column({ name: 'assignment_mode', type: 'varchar', length: 16 })
  assignmentMode!: MeetingBreakoutAssignmentMode;

  @Column({ name: 'duration_sec', type: 'int', nullable: true })
  durationSec!: number | null;

  @Column({ name: 'warning_sec', type: 'int', nullable: true })
  warningSec!: number | null;

  @Column({ name: 'opened_at', type: 'timestamptz', nullable: true })
  openedAt!: Date | null;

  @Column({ name: 'closes_at', type: 'timestamptz', nullable: true })
  closesAt!: Date | null;

  @Column({ name: 'warning_sent_at', type: 'timestamptz', nullable: true })
  warningSentAt!: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
