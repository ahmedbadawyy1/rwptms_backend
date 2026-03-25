import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('app_usage_summaries')
@Index(['userId', 'reportDate', 'appName'], { unique: true })
export class AppUsageSummary {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'report_date', type: 'date' })
  reportDate!: string;

  @Column({ name: 'app_name', type: 'varchar', length: 255 })
  appName!: string;

  @Column({ name: 'app_category', type: 'varchar', length: 30, nullable: true })
  appCategory!: string | null;

  @Column({ name: 'total_secs', type: 'int', default: 0 })
  totalSecs!: number;

  @Column({
    name: 'pct_of_day',
    type: 'decimal',
    precision: 5,
    scale: 2,
    nullable: true,
  })
  pctOfDay!: string | null;

  @Column({ name: 'generated_at', type: 'timestamptz' })
  generatedAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
