import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { InvitationStatus, ParticipantRole } from '../constants/meeting.enums';
import { Meeting } from './meeting.entity';

@Entity('meeting_invitations')
@Index('idx_meeting_invitations_meeting', ['meetingId'])
@Index('idx_meeting_invitations_email', ['email'])
export class MeetingInvitation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meeting_id' })
  meeting!: Meeting;

  @Column({ type: 'varchar', length: 255 })
  email!: string;

  @Column({ name: 'invited_by_identity_id', type: 'uuid' })
  invitedByIdentityId!: string;

  @Column({ type: 'varchar', length: 20, default: 'attendee' })
  role!: ParticipantRole;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: InvitationStatus;

  @Column({ name: 'invitation_token', type: 'varchar', length: 64, unique: true })
  invitationToken!: string;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @Column({ name: 'accepted_at', type: 'timestamptz', nullable: true })
  acceptedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
