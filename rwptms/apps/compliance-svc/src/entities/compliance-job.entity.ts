import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export type ComplianceJobType = 'export' | 'delete';
export type ComplianceJobStatus =
  | 'queued'
  | 'processing'
  | 'ready'
  | 'failed'
  | 'pending_approval'
  | 'approved'
  | 'in_progress'
  | 'completed';

@Entity('compliance_jobs')
export class ComplianceJob {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ name: 'requested_by_user_id', type: 'uuid' })
  requestedByUserId!: string;

  @Column({ type: 'varchar', length: 20 })
  type!: ComplianceJobType;

  @Column({ type: 'varchar', length: 30, default: 'queued' })
  status!: ComplianceJobStatus;

  @Column({ type: 'jsonb', nullable: true })
  result!: Record<string, unknown> | null;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;
}
