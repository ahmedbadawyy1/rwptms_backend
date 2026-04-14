import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Project } from './project.entity';
import { Workflow } from './workflow.entity';

/** Board config: visualization layer over workflow statuses. */
@Entity('project_boards')
@Index('idx_project_boards_project', ['projectId'])
export class ProjectBoard {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id', type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, (p) => p.boards, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ type: 'varchar', length: 120, default: 'Default Board' })
  name!: string;

  @Column({ name: 'is_default', type: 'boolean', default: false })
  isDefault!: boolean;

  @Column({ name: 'workflow_id', type: 'uuid', nullable: true })
  workflowId!: string | null;

  @ManyToOne(() => Workflow, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'workflow_id' })
  workflow?: Workflow | null;

  @Column({ type: 'varchar', length: 20, default: 'scrum' })
  type!: string;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  columns!: Array<Record<string, unknown>>;

  @Column({ name: 'swimlane_type', type: 'varchar', length: 50, nullable: true })
  swimlaneType!: string | null;

  @Column({ name: 'wip_limits', type: 'jsonb', nullable: true })
  wipLimits!: Record<string, unknown> | null;

  @Column({ name: 'board_filter', type: 'jsonb', nullable: true })
  boardFilter!: Record<string, unknown> | null;
}
