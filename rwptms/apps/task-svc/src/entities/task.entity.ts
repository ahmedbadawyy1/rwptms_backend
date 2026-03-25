import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  ManyToOne,
  OneToMany,
  JoinColumn,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { TaskDependency } from './task-dependency.entity.js';
import { TaskComment } from './task-comment.entity.js';
import { TaskAttachment } from './task-attachment.entity.js';
import { TaskHistory } from './task-history.entity.js';

export const TASK_STATUS_VALUES = [
  'todo',
  'in_progress',
  'review',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUS_VALUES)[number];

export const TASK_PRIORITY_VALUES = [
  'critical',
  'high',
  'medium',
  'low',
] as const;
export type TaskPriority = (typeof TASK_PRIORITY_VALUES)[number];

@Entity('tasks')
@Index(['projectId', 'columnId'])
@Index(['projectId', 'position'])
export class Task {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'project_id' })
  projectId!: string;

  @Column({ name: 'column_id' })
  columnId!: string;

  @Column({ name: 'parent_task_id', type: 'uuid', nullable: true })
  parentTaskId!: string | null;

  @Column({ type: 'varchar', length: 500 })
  title!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'assignee_id', type: 'uuid', nullable: true })
  assigneeId!: string | null;

  @Column({ name: 'created_by' })
  createdBy!: string;

  @Column({ type: 'varchar', length: 20 })
  status!: TaskStatus;

  @Column({ type: 'varchar', length: 20, default: 'medium' })
  priority!: TaskPriority;

  @Column({ name: 'due_date', type: 'date', nullable: true })
  dueDate!: string | null;

  @Column({
    name: 'estimated_hours',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  estimatedHours!: string | null;

  @Column({
    name: 'actual_hours',
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  actualHours!: string;

  @Column({ type: 'int', default: 0 })
  position!: number;

  @Column({ type: 'simple-array', nullable: true })
  tags!: string[] | null;

  @Column({ name: 'completed_at', type: 'timestamptz', nullable: true })
  completedAt!: Date | null;

  @Column({ name: 'is_archived', default: false })
  isArchived!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Task, (t: Task) => t.subtasks, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'parent_task_id' })
  parentTask!: Task | null;

  @OneToMany(() => Task, (t: Task) => t.parentTask)
  subtasks!: Task[];

  @OneToMany(() => TaskDependency, (d: TaskDependency) => d.task)
  dependencies!: TaskDependency[];

  @OneToMany(() => TaskDependency, (d: TaskDependency) => d.dependsOn)
  dependents!: TaskDependency[];

  @OneToMany(() => TaskComment, (c: TaskComment) => c.task)
  comments!: TaskComment[];

  @OneToMany(() => TaskAttachment, (a: TaskAttachment) => a.task)
  attachments!: TaskAttachment[];

  @OneToMany(() => TaskHistory, (h: TaskHistory) => h.task)
  history!: TaskHistory[];
}
