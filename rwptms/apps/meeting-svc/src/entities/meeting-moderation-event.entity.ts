import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const MEETING_MODERATION_ACTIONS = [
  'mute_all',
  'mute_participant',
  'allow_unmute_changed',
  'request_unmute',
  'kick_participant',
] as const;

export type MeetingModerationAction =
  (typeof MEETING_MODERATION_ACTIONS)[number];

@Entity('meeting_moderation_event')
@Index('idx_meeting_moderation_meeting', ['meetingId', 'occurredAt'])
export class MeetingModerationEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'actor_user_id', type: 'uuid', nullable: true })
  actorUserId!: string | null;

  @Column({ name: 'target_participant_id', type: 'uuid', nullable: true })
  targetParticipantId!: string | null;

  @Column({ type: 'varchar', length: 64 })
  action!: MeetingModerationAction;

  @Column({ type: 'jsonb', default: {} })
  metadata!: Record<string, unknown>;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
