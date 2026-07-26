import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Project } from './project.entity';

@Entity('project_risks')
@Index('idx_project_risks_project', ['projectId'])
@Index('idx_project_risks_org', ['organizationId'])
export class ProjectRisk {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'project_id', type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ type: 'varchar', length: 300 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  /** low | medium | high | critical */
  @Column({ type: 'varchar', length: 20, default: 'medium' })
  probability!: string;

  /** low | medium | high | critical */
  @Column({ type: 'varchar', length: 20, default: 'medium' })
  impact!: string;

  /** open | mitigating | closed */
  @Column({ type: 'varchar', length: 30, default: 'open' })
  status!: string;

  @Column({ name: 'owner_user_id', type: 'uuid', nullable: true })
  ownerUserId!: string | null;

  @Column({ type: 'text', nullable: true })
  mitigation!: string | null;

  @Column({ name: 'related_issue_id', type: 'uuid', nullable: true })
  relatedIssueId!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
