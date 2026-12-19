import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type {
  MeetingAccessPolicy,
  MeetingKind,
  MeetingRecurrenceRule,
  MeetingSettings,
  MeetingStatus,
} from '../constants/meeting.enums';
import { MeetingParticipant } from './meeting-participant.entity';

@Entity('meetings')
@Index('idx_meetings_org_starts', ['organizationId', 'startsAt'])
@Index('idx_meetings_series_starts', ['seriesId', 'startsAt'])
export class Meeting {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  /** Null for no-login personal Meet meetings (host proves with hostSecret). */
  @Column({ name: 'host_user_id', type: 'uuid', nullable: true })
  hostUserId!: string | null;

  /** Taskio Meet persistent owner (local / Google / Microsoft identity). */
  @Column({ name: 'organizer_identity_id', type: 'uuid', nullable: true })
  organizerIdentityId!: string | null;

  @Column({ name: 'access_policy', type: 'jsonb', default: () => "'{}'" })
  accessPolicy!: MeetingAccessPolicy;

  /** SHA-256 of one-time host secret (returned once on public create). */
  @Column({ name: 'host_secret_hash', type: 'varchar', length: 128, nullable: true })
  hostSecretHash!: string | null;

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

  @Column({ type: 'varchar', length: 20, default: 'scheduled' })
  kind!: MeetingKind;

  @Column({ name: 'meeting_code', type: 'varchar', length: 16, nullable: true, unique: true })
  meetingCode!: string | null;

  @Column({ name: 'livekit_room', type: 'varchar', length: 120, unique: true })
  livekitRoom!: string;

  /** Fixed series join token on one-off meetings and series anchors; null on child occurrences. */
  @Column({ name: 'join_token', type: 'varchar', length: 64, nullable: true, unique: true })
  joinToken!: string | null;

  /** Present only on the series anchor (occurrence_index 0). */
  @Column({ name: 'recurrence_rule', type: 'jsonb', nullable: true })
  recurrenceRule!: MeetingRecurrenceRule | null;

  /** Shared by all occurrences in a series; equals anchor id. */
  @Column({ name: 'series_id', type: 'uuid', nullable: true })
  seriesId!: string | null;

  @Column({ name: 'occurrence_index', type: 'int', nullable: true })
  occurrenceIndex!: number | null;

  @Column({ name: 'passcode_hash', type: 'varchar', length: 255, nullable: true })
  passcodeHash!: string | null;

  @Column({ name: 'passcode_enabled', type: 'boolean', default: false })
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
