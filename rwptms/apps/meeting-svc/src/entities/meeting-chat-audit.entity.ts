import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { ChatMessageType } from '../constants/meeting.enums';

@Entity('meeting_chat_audit_log')
@Index('idx_meeting_chat_audit_purge', ['purgeAt'])
@Index('idx_meeting_chat_audit_meeting', ['meetingId', 'sentAt'])
export class MeetingChatAudit {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'sender_user_id', type: 'uuid', nullable: true })
  senderUserId!: string | null;

  @Column({ name: 'guest_display_name', type: 'varchar', length: 255, nullable: true })
  guestDisplayName!: string | null;

  @Column({ type: 'text' })
  body!: string;

  @Column({ name: 'message_type', type: 'varchar', length: 32, default: 'text' })
  messageType!: ChatMessageType;

  @Column({ name: 'sent_at', type: 'timestamptz' })
  sentAt!: Date;

  @Column({ name: 'purge_at', type: 'timestamptz' })
  purgeAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
