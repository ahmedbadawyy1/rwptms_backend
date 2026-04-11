import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const CHANNEL_MEMBER_ROLES = ['owner', 'manager', 'member'] as const;
export type ChannelMemberRole = (typeof CHANNEL_MEMBER_ROLES)[number];

@Entity('channel_members')
@Index(['channelId', 'userId'], { unique: true })
@Index(['userId'])
@Index(['channelId'])
export class ChannelMember {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'channel_id', type: 'uuid' })
  channelId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 20, default: 'member' })
  role!: ChannelMemberRole;

  @Column({ name: 'last_read_at', type: 'timestamptz', nullable: true })
  lastReadAt!: Date | null;

  @Column({ name: 'is_muted', type: 'boolean', default: false })
  isMuted!: boolean;

  @CreateDateColumn({ name: 'joined_at' })
  joinedAt!: Date;
}
