import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const REPORT_EXPORT_FORMAT = ['pdf', 'csv'] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMAT)[number];

export const REPORT_EXPORT_STATUS = [
  'pending',
  'generating',
  'ready',
  'failed',
  'deleted',
] as const;
export type ReportExportStatus = (typeof REPORT_EXPORT_STATUS)[number];

@Entity('report_exports')
export class ReportExport {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'requested_by', type: 'uuid' })
  requestedBy!: string;

  @Column({ name: 'report_type', type: 'varchar', length: 50 })
  reportType!: string;

  @Column({ type: 'varchar', length: 10 })
  format!: ReportExportFormat;

  @Column({ type: 'jsonb', nullable: true })
  parameters!: Record<string, unknown> | null;

  @Column({ type: 'varchar', length: 20, default: 'pending' })
  status!: ReportExportStatus;

  @Column({ name: 'file_path', type: 'varchar', length: 512, nullable: true })
  filePath!: string | null;

  @Column({ name: 'file_size', type: 'bigint', nullable: true })
  fileSize!: string | null;

  @Column({ name: 'generated_at', type: 'timestamptz', nullable: true })
  generatedAt!: Date | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
