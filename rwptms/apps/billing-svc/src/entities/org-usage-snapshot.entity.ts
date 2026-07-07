import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('org_usage_snapshots')
@Index(['orgId', 'metric', 'periodStart'], { unique: true })
export class OrgUsageSnapshot {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  /** e.g. seats, projects, storage_bytes, collab.meetings.hours */
  @Column({ length: 80 })
  metric!: string;

  @Column({ type: 'numeric', precision: 14, scale: 4, default: 0 })
  used!: string;

  @Column({ name: 'period_start', type: 'timestamptz', nullable: true })
  periodStart!: Date | null;

  @Column({ name: 'period_end', type: 'timestamptz', nullable: true })
  periodEnd!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
