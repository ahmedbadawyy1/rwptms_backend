import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Issue } from './issue.entity';

/** JP-004 — append-only audit trail for issue changes. */
@Entity('issue_activity')
@Index('idx_issue_activity_issue', ['issueId', 'createdAt'])
export class IssueActivity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'issue_id', type: 'uuid' })
  issueId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'issue_id' })
  issue!: Issue;

  @Column({ name: 'actor_user_id', type: 'uuid' })
  actorUserId!: string;

  /** e.g. created, updated, status_changed, comment_added, assigned, deleted, ranked, link_added, link_removed */
  @Column({ type: 'varchar', length: 64 })
  action!: string;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  payload!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
