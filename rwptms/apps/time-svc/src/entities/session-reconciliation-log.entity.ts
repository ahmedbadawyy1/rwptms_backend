import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('session_reconciliation_logs')
@Index(['organizationId', 'userId', 'createdAt'])
export class SessionReconciliationLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'work_session_id', type: 'uuid', nullable: true })
  workSessionId!: string | null;

  @Column({ name: 'sync_started_at', type: 'timestamptz', nullable: true })
  syncStartedAt!: Date | null;

  @Column({ name: 'sync_ended_at', type: 'timestamptz', nullable: true })
  syncEndedAt!: Date | null;

  @Column({ name: 'records_count', type: 'int', default: 0 })
  recordsCount!: number;

  @Column({ type: 'varchar', length: 30, default: 'applied' })
  status!: string;

  @Column({ name: 'conflict_reason', type: 'text', nullable: true })
  conflictReason!: string | null;

  @Column({ name: 'client_clock_drift_ms', type: 'int', nullable: true })
  clientClockDriftMs!: number | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
