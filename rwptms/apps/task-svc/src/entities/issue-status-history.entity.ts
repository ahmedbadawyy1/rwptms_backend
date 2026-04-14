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

@Entity('issue_status_history')
@Index('idx_status_history_issue', ['issueId', 'changedAt'])
export class IssueStatusHistory {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'issue_id' })
  issueId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'issue_id' })
  issue!: Issue;

  @Column({ name: 'from_status', type: 'varchar', length: 50, nullable: true })
  fromStatus!: string | null;

  @Column({ name: 'to_status', type: 'varchar', length: 50 })
  toStatus!: string;

  @Column({
    name: 'transition_note',
    type: 'text',
    nullable: true,
  })
  transitionNote!: string | null;

  @Column({ name: 'changed_by' })
  changedBy!: string;

  @CreateDateColumn({ name: 'changed_at' })
  changedAt!: Date;
}
