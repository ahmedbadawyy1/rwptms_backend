import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { ScanStatus } from '../constants/meeting.enums';

@Entity('meeting_attachment')
@Index('idx_meeting_attachment_meeting', ['meetingId', 'uploadedAt'])
@Index('idx_meeting_attachment_expires', ['expiresAt'])
export class MeetingAttachment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'meeting_id', type: 'uuid' })
  meetingId!: string;

  @Column({ name: 'uploaded_by_user_id', type: 'uuid', nullable: true })
  uploadedByUserId!: string | null;

  @Column({ name: 'uploaded_by_participant_id', type: 'uuid', nullable: true })
  uploadedByParticipantId!: string | null;

  @Column({ name: 'file_name', type: 'varchar', length: 512 })
  fileName!: string;

  @Column({ name: 'mime_type', type: 'varchar', length: 128 })
  mimeType!: string;

  @Column({ name: 'size_bytes', type: 'int' })
  sizeBytes!: number;

  @Column({ name: 'storage_key', type: 'varchar', length: 1024 })
  storageKey!: string;

  @Column({ name: 'scan_status', type: 'varchar', length: 32, default: 'pending' })
  scanStatus!: ScanStatus;

  @Column({ name: 'uploaded_at', type: 'timestamptz' })
  uploadedAt!: Date;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
