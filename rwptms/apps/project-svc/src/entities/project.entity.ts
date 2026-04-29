import type { WorkflowConfigV1 } from '@rwptms/shared';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { ProjectKeySequence } from './project-key-sequence.entity';
import { ProjectBoard } from './project-board.entity';

/** §15.1 — projects table (project-svc). */
@Entity('projects')
@Index('idx_projects_org', ['organizationId'])
export class Project {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 150 })
  name!: string;

  /** Short prefix for issue keys, e.g. RWPT → RWPT-1 */
  @Column({ type: 'varchar', length: 10, unique: true })
  key!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  @Column({ name: 'target_date', type: 'date', nullable: true })
  targetDate!: string | null;

  @Column({ name: 'estimated_hours', type: 'numeric', nullable: true })
  estimatedHours!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'scrum' })
  type!: string;

  @Column({ name: 'lead_id', type: 'uuid', nullable: true })
  leadId!: string | null;

  @Column({ name: 'icon_url', type: 'varchar', length: 500, nullable: true })
  iconUrl!: string | null;

  @Column({ type: 'varchar', length: 7, default: '#6366F1' })
  color!: string;

  @Column({ name: 'is_private', default: false })
  isPrivate!: boolean;

  @Column({ type: 'varchar', length: 20, default: 'active' })
  status!: string;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToOne(() => ProjectKeySequence, (seq) => seq.project, { cascade: true })
  keySequence?: ProjectKeySequence;

  @OneToMany(() => ProjectBoard, (b) => b.project)
  boards?: ProjectBoard[];

  /** JP-020 — status transition graph; null uses service default. */
  @Column({ name: 'workflow_config', type: 'jsonb', nullable: true })
  workflowConfig!: WorkflowConfigV1 | null;
}
