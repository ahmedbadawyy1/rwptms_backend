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
  ParticipantRole,
  ParticipantType,
  RsvpStatus,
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

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
