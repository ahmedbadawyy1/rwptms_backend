import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Issue } from './issue.entity';

@Entity('issue_attachments')
export class IssueAttachment {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'issue_id' })
  issueId!: string;

  @ManyToOne(() => Issue, (i) => i.attachments, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'issue_id' })
  issue!: Issue;

  @Column({ name: 'user_id' })
  userId!: string;

  @Column({ name: 'file_name', type: 'varchar', length: 255 })
  fileName!: string;

  @Column({ name: 'file_size', type: 'bigint', nullable: true })
  fileSize!: string | null;

  @Column({ name: 'file_type', type: 'varchar', length: 100, nullable: true })
  fileType!: string | null;

  @Column({ name: 'storage_path', type: 'varchar', length: 500, nullable: true })
  storagePath!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
