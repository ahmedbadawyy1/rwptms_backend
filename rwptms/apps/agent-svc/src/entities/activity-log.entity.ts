import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const ACTIVITY_TYPE_VALUES = ['active', 'idle'] as const;
export type ActivityType = (typeof ACTIVITY_TYPE_VALUES)[number];

export const APP_CATEGORY_VALUES = [
  'uncategorized',
  'productive',
  'unproductive',
  'neutral',
] as const;
export type AppCategory = (typeof APP_CATEGORY_VALUES)[number];

@Entity('activity_logs')
@Index(['userId', 'appName', 'startedAt'], { unique: true })
export class ActivityLog {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'work_session_id', type: 'uuid', nullable: true })
  workSessionId!: string | null;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'app_name', type: 'varchar', length: 255 })
  appName!: string;

  @Column({
    name: 'window_title',
    type: 'varchar',
    length: 500,
    nullable: true,
  })
  windowTitle!: string | null;

  /** Browser active tab URL when the agent can read it (e.g. AppleScript on macOS). */
  @Column({
    name: 'active_tab_url',
    type: 'varchar',
    length: 2048,
    nullable: true,
  })
  activeTabUrl!: string | null;

  @Column({ name: 'activity_type', type: 'varchar', length: 20 })
  activityType!: ActivityType;

  @Column({
    name: 'app_category',
    type: 'varchar',
    length: 30,
    default: 'uncategorized',
  })
  appCategory!: AppCategory;

  @Column({ name: 'started_at', type: 'timestamptz' })
  startedAt!: Date;

  @Column({ name: 'ended_at', type: 'timestamptz', nullable: true })
  endedAt!: Date | null;

  @Column({ name: 'duration_secs', type: 'int', nullable: true })
  durationSecs!: number | null;

  @Column({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt!: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
