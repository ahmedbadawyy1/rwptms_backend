import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('meeting_question_votes')
@Index('idx_meeting_question_votes_unique', ['questionId', 'participantId'], {
  unique: true,
})
@Index('idx_meeting_question_votes_meeting', ['meetingId', 'questionId'])
export class MeetingQuestionVote {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'question_id', type: 'uuid' })
  questionId!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'participant_id', type: 'uuid' })
  participantId!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
