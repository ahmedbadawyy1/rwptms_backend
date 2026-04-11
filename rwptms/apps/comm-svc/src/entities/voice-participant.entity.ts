import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('voice_participants')
/** Non-unique: legacy DBs may have duplicate (room_id, user_id) rows; dedupe then add a UNIQUE migration if needed. */
@Index(['roomId', 'userId'])
export class VoiceParticipant {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'room_id', type: 'uuid' })
  roomId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @CreateDateColumn({ name: 'joined_at' })
  joinedAt!: Date;

  @Column({ name: 'left_at', type: 'timestamptz', nullable: true })
  leftAt!: Date | null;

  @Column({ name: 'is_muted', type: 'boolean', default: false })
  isMuted!: boolean;

  @Column({ name: 'is_video', type: 'boolean', default: false })
  isVideo!: boolean;

  @Column({ name: 'is_screen_sharing', type: 'boolean', default: false })
  isScreenSharing!: boolean;
}
