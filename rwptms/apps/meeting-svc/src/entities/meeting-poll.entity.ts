import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const MEETING_POLL_STATUSES = ['draft', 'live', 'closed'] as const;
export type MeetingPollStatus = (typeof MEETING_POLL_STATUSES)[number];

export const MEETING_POLL_CHOICE_TYPES = ['single', 'multi'] as const;
export type MeetingPollChoiceType = (typeof MEETING_POLL_CHOICE_TYPES)[number];

export type MeetingPollOption = {
  id: string;
  label: string;
};

@Entity('meeting_polls')
@Index('idx_meeting_polls_meeting', ['meetingId', 'createdAt'])
@Index('idx_meeting_polls_status', ['meetingId', 'status'])
export class MeetingPoll {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 500 })
  prompt!: string;

  @Column({ name: 'choice_type', type: 'varchar', length: 16 })
  choiceType!: MeetingPollChoiceType;

  @Column({ type: 'boolean', default: false })
  anonymous!: boolean;

  @Column({ name: 'share_results', type: 'boolean', default: false })
  shareResults!: boolean;

  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status!: MeetingPollStatus;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  options!: MeetingPollOption[];

  @Column({ name: 'created_by_participant_id', type: 'uuid', nullable: true })
  createdByParticipantId!: string | null;

  @Column({ name: 'launched_at', type: 'timestamptz', nullable: true })
  launchedAt!: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
