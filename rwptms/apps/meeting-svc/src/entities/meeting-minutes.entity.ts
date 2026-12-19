import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Meeting } from './meeting.entity';

export const MEETING_MINUTES_STATUSES = ['pending', 'ready', 'failed'] as const;
export type MeetingMinutesStatus = (typeof MEETING_MINUTES_STATUSES)[number];

@Entity('meeting_minutes')
@Index('idx_meeting_minutes_meeting', ['meetingId'], { unique: true })
@Index('idx_meeting_minutes_org', ['organizationId', 'createdAt'])
export class MeetingMinutes {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meeting_id' })
  meeting!: Meeting;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 16, default: 'pending' })
  status!: MeetingMinutesStatus;

  @Column({ type: 'text', nullable: true })
  summary!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  decisions!: string[];

  @Column({ name: 'action_items', type: 'jsonb', default: () => "'[]'::jsonb" })
  actionItems!: string[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  polls!: unknown[];

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  questions!: unknown[];

  @Column({ name: 'failure_reason', type: 'text', nullable: true })
  failureReason!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
