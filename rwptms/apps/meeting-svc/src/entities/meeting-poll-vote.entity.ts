import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('meeting_poll_votes')
@Index('idx_meeting_poll_votes_unique', ['pollId', 'participantId'], {
  unique: true,
})
@Index('idx_meeting_poll_votes_meeting', ['meetingId', 'pollId'])
export class MeetingPollVote {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'poll_id', type: 'uuid' })
  pollId!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'participant_id', type: 'uuid' })
  participantId!: string;

  @Column({ name: 'option_ids', type: 'jsonb', default: () => "'[]'::jsonb" })
  optionIds!: string[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
