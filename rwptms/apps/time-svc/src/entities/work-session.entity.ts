import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { WorkSessionBreak } from './work-session-break.entity.js';

export const WORK_SESSION_STATUS_VALUES = [
  'active',
  'on_break',
  'completed',
] as const;
export type WorkSessionStatus = (typeof WORK_SESSION_STATUS_VALUES)[number];

@Entity('work_sessions')
@Index(['userId', 'date'])
export class WorkSession {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id' })
  userId!: string;

  @Column({ name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: WorkSessionStatus;

  @Column({ name: 'checked_in_at', type: 'timestamptz' })
  checkedInAt!: Date;

  @Column({ name: 'checked_out_at', type: 'timestamptz', nullable: true })
  checkedOutAt!: Date | null;

  @Column({ name: 'total_secs', type: 'int', nullable: true })
  totalSecs!: number | null;

  @Column({ name: 'active_secs', type: 'int', nullable: true })
  activeSecs!: number | null;

  @Column({ name: 'idle_secs', type: 'int', nullable: true })
  idleSecs!: number | null;

  @Column({
    name: 'productivity_pct',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  productivityPct!: string | null;

  @Column({ type: 'date' })
  date!: string;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  @Column({
    name: 'agent_version',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  agentVersion!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @OneToMany(() => WorkSessionBreak, (b: WorkSessionBreak) => b.workSession)
  breaks!: WorkSessionBreak[];
}
