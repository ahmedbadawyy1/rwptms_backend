import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { IssuePriority, IssueType, IssueWorkflowStatus } from '../constants/issue.enums';
import { IssueComment } from './issue-comment.entity';
import { IssueAttachment } from './issue-attachment.entity';

/** §15.3 — issues (task-svc). */
@Entity('issues')
@Index('idx_issues_project', ['projectId'])
@Index('idx_issues_assignee', ['assigneeId'])
@Index('idx_issues_epic', ['epicId'])
@Index('idx_issues_status', ['projectId', 'status'])
@Index('idx_issues_rank', ['projectId', 'rank'])
export class Issue {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  projectId!: string;

  @Column({ name: 'organization_id' })
  organizationId!: string;

  /** e.g. RWPT-42 */
  @Column({ type: 'varchar', length: 20, unique: true })
  key!: string;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'issue_type', type: 'varchar', length: 20 })
  issueType!: IssueType | string;

  @Column({ type: 'varchar', length: 50, default: 'Backlog' })
  status!: IssueWorkflowStatus | string;

  @Column({ type: 'varchar', length: 20, default: 'Medium' })
  priority!: IssuePriority | string;

  @Column({ name: 'assignee_id', type: 'uuid', nullable: true })
  assigneeId!: string | null;

  @Column({ name: 'reporter_id', type: 'uuid' })
  reporterId!: string;

  @Column({ name: 'epic_id', type: 'uuid', nullable: true })
  epicId!: string | null;

  /** JP-074 — project release / version (id from project_versions in project-svc). */
  @Column({ name: 'version_id', type: 'uuid', nullable: true })
  versionId!: string | null;

  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId!: string | null;

  @Column({ name: 'sprint_id', type: 'uuid', nullable: true })
  sprintId!: string | null;

  @Column({ name: 'story_points', type: 'smallint', nullable: true })
  storyPoints!: number | null;

  @Column({ name: 'original_est', type: 'int', default: 0 })
  originalEst!: number;

  @Column({ name: 'remaining_est', type: 'int', default: 0 })
  remainingEst!: number;

  @Column({ name: 'time_logged', type: 'int', default: 0 })
  timeLogged!: number;

  @Column({ type: 'varchar', length: 64, default: 'U' })
  rank!: string;

  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate!: string | null;

  @Column({ name: 'start_date', type: 'date', nullable: true })
  startDate!: string | null;

  /** Snapshot of plan for Gantt planned-vs-actual. */
  @Column({ name: 'baseline_start_date', type: 'date', nullable: true })
  baselineStartDate!: string | null;

  @Column({ name: 'baseline_due_date', type: 'date', nullable: true })
  baselineDueDate!: string | null;

  @Column({ name: 'recurrence_rule', type: 'jsonb', nullable: true })
  recurrenceRule!: Record<string, unknown> | null;

  @Column({ name: 'recurrence_parent_id', type: 'uuid', nullable: true })
  recurrenceParentId!: string | null;

  @Column({ type: 'text', array: true, default: '{}' })
  labels!: string[];

  @Column({ name: 'custom_fields', type: 'jsonb', default: () => "'{}'::jsonb" })
  customFields!: Record<string, unknown>;

  @Column({ name: 'started_at', type: 'timestamptz', nullable: true })
  startedAt!: Date | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  resolution!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  /** §16.2 soft delete */
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @OneToMany(() => IssueComment, (c) => c.issue)
  comments!: IssueComment[];

  @OneToMany(() => IssueAttachment, (a) => a.issue)
  attachments!: IssueAttachment[];
}
