import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { EngagementEventType } from '../constants/meeting.enums';

@Entity('meeting_engagement_event')
@Index('idx_meeting_engagement_meeting', ['meetingId', 'occurredAt'])
export class MeetingEngagementEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'participant_id', type: 'uuid', nullable: true })
  participantId!: string | null;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'event_type', type: 'varchar', length: 32 })
  eventType!: EngagementEventType;

  @Column({ type: 'varchar', length: 16, nullable: true })
  emoji!: string | null;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
