import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

export const STANDUP_SUMMARY_SOURCES = ['llm', 'rule_based'] as const;
export type StandupSummarySource = (typeof STANDUP_SUMMARY_SOURCES)[number];

@Entity('standup_summaries')
@Index(['organizationId', 'targetUserId', 'summaryDate'])
export class StandupSummary {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'target_user_id', type: 'uuid' })
  targetUserId!: string;

  @Column({ name: 'summary_date', type: 'date' })
  summaryDate!: string;

  @Column({ name: 'summary_text', type: 'text' })
  summaryText!: string;

  @Column({ type: 'varchar', length: 20, default: 'rule_based' })
  source!: StandupSummarySource;

  @Column({ type: 'varchar', length: 120, nullable: true })
  model!: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  context!: Record<string, unknown>;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
