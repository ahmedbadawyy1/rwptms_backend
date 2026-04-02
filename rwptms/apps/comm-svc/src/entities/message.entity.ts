import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const MESSAGE_CONTENT_TYPES = ['text', 'system', 'file'] as const;
export type MessageContentType = (typeof MESSAGE_CONTENT_TYPES)[number];

@Entity('messages')
@Index(['channelId', 'createdAt'])
@Index(['parentId'])
export class Message {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'channel_id', type: 'uuid' })
  channelId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'text', nullable: true })
  content!: string | null;

  @Column({ name: 'content_type', type: 'varchar', length: 20, default: 'text' })
  contentType!: MessageContentType;

  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId!: string | null;

  @Column({ name: 'is_edited', type: 'boolean', default: false })
  isEdited!: boolean;

  @Column({ name: 'is_deleted', type: 'boolean', default: false })
  isDeleted!: boolean;

  @Column({ type: 'jsonb', default: '{}' })
  reactions!: Record<string, string[]>;

  @Column({ type: 'uuid', array: true, nullable: true })
  mentions!: string[] | null;

  @Column({ name: 'is_pinned', type: 'boolean', default: false })
  isPinned!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @Column({ name: 'edited_at', type: 'timestamptz', nullable: true })
  editedAt!: Date | null;
}
