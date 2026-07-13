import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { RecordingEventType } from '../constants/meeting.enums';

@Entity('meeting_recording_event')
@Index('idx_meeting_recording_meeting', ['meetingId', 'occurredAt'])
export class MeetingRecordingEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId!: string | null;

  @Column({ name: 'actor_participant_id', type: 'uuid', nullable: true })
  actorParticipantId!: string | null;

  @Column({ name: 'event_type', type: 'varchar', length: 32 })
  eventType!: RecordingEventType;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
