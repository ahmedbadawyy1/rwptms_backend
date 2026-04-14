import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { Issue } from './issue.entity';
import type { IssueLinkType } from '../constants/issue.enums';

@Entity('issue_links')
@Unique(['sourceId', 'targetId', 'linkType'])
@Index('idx_issue_links_source', ['sourceId'])
export class IssueLink {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'source_id' })
  sourceId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'source_id' })
  source!: Issue;

  @Column({ name: 'target_id' })
  targetId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'target_id' })
  target!: Issue;

  @Column({ name: 'link_type', type: 'varchar', length: 30 })
  linkType!: IssueLinkType | string;

  @Column({ name: 'created_by' })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
