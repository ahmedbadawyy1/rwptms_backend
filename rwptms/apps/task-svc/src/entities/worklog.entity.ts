import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Issue } from './issue.entity';
import type { WorklogSource } from '../constants/issue.enums';

@Entity('worklogs')
export class Worklog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'issue_id' })
  issueId!: string;

  @ManyToOne(() => Issue, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'issue_id' })
  issue!: Issue;

  @Column({ name: 'user_id' })
  userId!: string;

  @Column({ name: 'time_spent', type: 'int' })
  timeSpent!: number;

  @Column({ name: 'logged_date', type: 'date', default: () => 'CURRENT_DATE' })
  loggedDate!: string;

  @Column({ type: 'text', nullable: true })
  comment!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'manual' })
  source!: WorklogSource | string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
