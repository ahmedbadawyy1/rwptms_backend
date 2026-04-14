import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';
import { Project } from './project.entity';

/**
 * §10 — Automation rules (Trigger → Condition → Action).
 * `template_key` set for built-in §10.4 seeds; admin toggles `is_active`.
 */
@Entity('automation_rules')
@Index('idx_automation_rules_project', ['projectId'])
@Unique('uq_automation_rules_project_template', ['projectId', 'templateKey'])
export class AutomationRule {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id', type: 'uuid' })
  projectId!: string;

  @ManyToOne(() => Project, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'project_id' })
  project!: Project;

  @Column({ type: 'varchar', length: 200 })
  name!: string;

  /** §10.1 trigger id, e.g. issue_created, sprint_started */
  @Column({ name: 'trigger_type', type: 'varchar', length: 64 })
  triggerType!: string;

  @Column({ name: 'trigger_config', type: 'jsonb', default: () => "'{}'::jsonb" })
  triggerConfig!: Record<string, unknown>;

  /** e.g. always, issue_type, priority_in, compound */
  @Column({ name: 'condition_type', type: 'varchar', length: 64 })
  conditionType!: string;

  @Column({ name: 'condition_config', type: 'jsonb', default: () => "'{}'::jsonb" })
  conditionConfig!: Record<string, unknown>;

  /** assign, change_status, notify, comment, webhook */
  @Column({ name: 'action_type', type: 'varchar', length: 64 })
  actionType!: string;

  @Column({ name: 'action_config', type: 'jsonb', default: () => "'{}'::jsonb" })
  actionConfig!: Record<string, unknown>;

  @Column({ name: 'is_active', default: false })
  isActive!: boolean;

  /** Stable id for §10.4 template rows (unique per project when set) */
  @Column({ name: 'template_key', type: 'varchar', length: 64, nullable: true })
  templateKey!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
