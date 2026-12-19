import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('meeting_bans')
@Index('idx_meeting_bans_meeting', ['meetingId', 'createdAt'])
@Index('idx_meeting_bans_active', ['meetingId', 'liftedAt'])
export class MeetingBan {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'participant_id', type: 'uuid' })
  participantId!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'taskio_identity_id', type: 'uuid', nullable: true })
  taskioIdentityId!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  identity!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ name: 'external_provider', type: 'varchar', length: 20, nullable: true })
  externalProvider!: string | null;

  @Column({ name: 'external_subject_id', type: 'varchar', length: 255, nullable: true })
  externalSubjectId!: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'" })
  identities!: string[];

  @Column({ name: 'banned_by_user_id', type: 'uuid', nullable: true })
  bannedByUserId!: string | null;

  @Column({ name: 'banned_by_participant_id', type: 'uuid', nullable: true })
  bannedByParticipantId!: string | null;

  @Column({ name: 'lifted_at', type: 'timestamptz', nullable: true })
  liftedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
