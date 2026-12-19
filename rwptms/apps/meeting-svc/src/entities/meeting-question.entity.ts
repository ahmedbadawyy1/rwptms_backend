import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const MEETING_QUESTION_STATUSES = [
  'open',
  'answered',
  'dismissed',
] as const;
export type MeetingQuestionStatus = (typeof MEETING_QUESTION_STATUSES)[number];

@Entity('meeting_questions')
@Index('idx_meeting_questions_meeting', ['meetingId', 'createdAt'])
@Index('idx_meeting_questions_status', ['meetingId', 'status'])
export class MeetingQuestion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'participant_id', type: 'uuid' })
  participantId!: string;

  @Column({ type: 'varchar', length: 1000 })
  body!: string;

  @Column({ type: 'boolean', default: false })
  anonymous!: boolean;

  @Column({ type: 'varchar', length: 16, default: 'open' })
  status!: MeetingQuestionStatus;

  @Column({ type: 'text', nullable: true })
  answer!: string | null;

  @Column({ name: 'answered_by_participant_id', type: 'uuid', nullable: true })
  answeredByParticipantId!: string | null;

  @Column({ name: 'upvote_count', type: 'int', default: 0 })
  upvoteCount!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
