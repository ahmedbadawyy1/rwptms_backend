import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const SCREENSHOT_STATUS_VALUES = [
  'pending',
  'uploaded',
  'deleted',
  /** Object key in DB but file missing from storage (seed/import drift). */
  'missing_object',
] as const;
export type ScreenshotStatus = (typeof SCREENSHOT_STATUS_VALUES)[number];

@Entity('screenshots')
@Index(['userId', 'capturedAt'])
@Index(['organizationId', 'capturedAt'])
export class Screenshot {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'work_session_id', type: 'uuid', nullable: true })
  workSessionId!: string | null;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: ScreenshotStatus;

  @Column({
    name: 'storage_path',
    type: 'varchar',
    length: 512,
    nullable: true,
  })
  storagePath!: string | null;

  @Column({ name: 'file_size', type: 'bigint', nullable: true })
  fileSize!: string | null;

  @Column({
    name: 'thumbnail_path',
    type: 'varchar',
    length: 512,
    nullable: true,
  })
  thumbnailPath!: string | null;

  @Column({ name: 'checksum', type: 'varchar', length: 64, nullable: true })
  checksum!: string | null;

  @Column({ name: 'captured_at', type: 'timestamptz' })
  capturedAt!: Date;

  @Column({ name: 'window_title', type: 'varchar', length: 500, nullable: true })
  windowTitle!: string | null;

  @Column({ name: 'uploaded_at', type: 'timestamptz', nullable: true })
  uploadedAt!: Date | null;

  @Column({ name: 'retention_days', type: 'int', default: 30 })
  retentionDays!: number;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
