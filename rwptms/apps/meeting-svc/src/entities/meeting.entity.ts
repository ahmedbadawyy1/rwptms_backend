import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { MeetingSettings, MeetingStatus } from '../constants/meeting.enums';
import { MeetingParticipant } from './meeting-participant.entity';

@Entity('meetings')
@Index('idx_meetings_org_starts', ['organizationId', 'startsAt'])
export class Meeting {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'host_user_id', type: 'uuid' })
  hostUserId!: string;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'starts_at', type: 'timestamptz' })
  startsAt!: Date;

  @Column({ name: 'ends_at', type: 'timestamptz' })
  endsAt!: Date;

  @Column({ type: 'varchar', length: 64, default: 'UTC' })
  timezone!: string;

  @Column({ type: 'varchar', length: 20, default: 'scheduled' })
  status!: MeetingStatus;

  @Column({ name: 'livekit_room', type: 'varchar', length: 120, unique: true })
  livekitRoom!: string;

  @Column({ name: 'join_token', type: 'varchar', length: 64, unique: true })
  joinToken!: string;

  @Column({ name: 'passcode_hash', type: 'varchar', length: 128, nullable: true })
  passcodeHash!: string | null;

  @Column({ name: 'passcode_enabled', type: 'boolean', default: true })
  passcodeEnabled!: boolean;

  @Column({ name: 'reminder_email_enabled', type: 'boolean', default: false })
  reminderEmailEnabled!: boolean;

  @Column({ name: 'reminder_email_sent_at', type: 'timestamptz', nullable: true })
  reminderEmailSentAt!: Date | null;

  @Column({ type: 'jsonb', default: {} })
  settings!: MeetingSettings;

  @Column({
    name: 'linked_task_ids',
    type: 'uuid',
    array: true,
    default: () => "'{}'",
  })
  linkedTaskIds!: string[];

  @Column({ name: 'recording_url', type: 'text', nullable: true })
  recordingUrl!: string | null;

  @Column({ name: 'recording_duration_sec', type: 'int', nullable: true })
  recordingDurationSec!: number | null;

  @Column({ name: 'whiteboard_id', type: 'uuid', nullable: true })
  whiteboardId!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'cancelled_at', type: 'timestamptz', nullable: true })
  cancelledAt!: Date | null;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt!: Date | null;

  @OneToMany(() => MeetingParticipant, (p) => p.meeting)
  participants!: MeetingParticipant[];
}
