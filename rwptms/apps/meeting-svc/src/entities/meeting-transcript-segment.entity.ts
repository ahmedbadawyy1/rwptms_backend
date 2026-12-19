import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Meeting } from './meeting.entity';

@Entity('meeting_transcript_segments')
@Index('idx_meeting_transcript_meeting_start', ['meetingId', 'startMs'])
@Index('idx_meeting_transcript_org_meeting', ['organizationId', 'meetingId'])
export class MeetingTranscriptSegment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @ManyToOne(() => Meeting, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meeting_id' })
  meeting!: Meeting;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'participant_id', type: 'uuid', nullable: true })
  participantId!: string | null;

  @Column({ name: 'speaker_identity', type: 'varchar', length: 255 })
  speakerIdentity!: string;

  @Column({ name: 'speaker_name', type: 'varchar', length: 255, nullable: true })
  speakerName!: string | null;

  @Column({ name: 'start_ms', type: 'int' })
  startMs!: number;

  @Column({ name: 'end_ms', type: 'int' })
  endMs!: number;

  @Column({ type: 'varchar', length: 16, default: 'en' })
  language!: string;

  @Column({ type: 'text' })
  text!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
