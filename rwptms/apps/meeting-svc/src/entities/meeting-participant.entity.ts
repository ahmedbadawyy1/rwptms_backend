import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type {
  JoinSource,
  ParticipantIdentityType,
  ParticipantLifecycleStatus,
  ParticipantRole,
  ParticipantType,
  RsvpStatus,
  TaskioIdentityProvider,
} from '../constants/meeting.enums';
import { Meeting } from './meeting.entity';

@Entity('meeting_participants')
@Index('idx_meeting_participants_meeting', ['meetingId'])
export class MeetingParticipant {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, (m) => m.participants, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meeting_id' })
  meeting!: Meeting;

  @Column({ name: 'participant_type', type: 'varchar', length: 20 })
  participantType!: ParticipantType;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'taskio_identity_id', type: 'uuid', nullable: true })
  taskioIdentityId!: string | null;

  @Column({
    name: 'identity_type',
    type: 'varchar',
    length: 32,
    default: 'GUEST',
  })
  identityType!: ParticipantIdentityType;

  @Column({
    name: 'lifecycle_status',
    type: 'varchar',
    length: 20,
    default: 'invited',
  })
  lifecycleStatus!: ParticipantLifecycleStatus;

  @Column({ name: 'external_provider', type: 'varchar', length: 20, nullable: true })
  externalProvider!: TaskioIdentityProvider | null;

  @Column({ name: 'external_subject_id', type: 'varchar', length: 255, nullable: true })
  externalSubjectId!: string | null;

  @Column({ name: 'avatar_url', type: 'text', nullable: true })
  avatarUrl!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ name: 'display_name', type: 'varchar', length: 255, nullable: true })
  displayName!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'attendee' })
  role!: ParticipantRole;

  @Column({ name: 'rsvp_status', type: 'varchar', length: 20, default: 'pending' })
  rsvpStatus!: RsvpStatus;

  @Column({ name: 'join_source', type: 'varchar', length: 20, default: 'invited' })
  joinSource!: JoinSource;

  @Column({ name: 'invited_by', type: 'uuid', nullable: true })
  invitedBy!: string | null;

  @Column({ name: 'invited_at', type: 'timestamptz', nullable: true })
  invitedAt!: Date | null;

  @Column({ name: 'joined_at', type: 'timestamptz', nullable: true })
  joinedAt!: Date | null;

  @Column({ name: 'left_at', type: 'timestamptz', nullable: true })
  leftAt!: Date | null;

  /** SHA-256 of the signed anonymous-guest device token. */
  @Column({
    name: 'guest_device_hash',
    type: 'varchar',
    length: 64,
    nullable: true,
  })
  guestDeviceHash!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
