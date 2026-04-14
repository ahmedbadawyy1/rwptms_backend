import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';
import { Issue } from './issue.entity';

@Entity('issue_watchers')
export class IssueWatcher {
  @PrimaryColumn('uuid', { name: 'issue_id' })
  issueId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'issue_id' })
  issue!: Issue;

  @PrimaryColumn('uuid', { name: 'user_id' })
  userId!: string;
}
