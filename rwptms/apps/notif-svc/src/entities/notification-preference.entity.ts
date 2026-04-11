import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('notification_preferences')
export class NotificationPreference {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid', unique: true })
  userId!: string;

  @Column({ name: 'email_enabled', type: 'boolean', default: true })
  emailEnabled!: boolean;

  @Column({ name: 'in_app_enabled', type: 'boolean', default: true })
  inAppEnabled!: boolean;

  @Column({ name: 'task_overdue', type: 'boolean', default: true })
  taskOverdue!: boolean;

  @Column({ name: 'task_assigned', type: 'boolean', default: true })
  taskAssigned!: boolean;

  @Column({ name: 'kpi_breach', type: 'boolean', default: true })
  kpiBreach!: boolean;

  @Column({ name: 'report_ready', type: 'boolean', default: true })
  reportReady!: boolean;

  @Column({ name: 'daily_summary', type: 'boolean', default: true })
  dailySummary!: boolean;

  /** In-app + push routing for non-DM channels (general, team, custom). */
  @Column({ name: 'chat_messages', type: 'boolean', default: true })
  chatMessages!: boolean;

  /** Direct / DM conversations — can stay on while muting noisy channels in preferences. */
  @Column({ name: 'dm_messages', type: 'boolean', default: true })
  dmMessages!: boolean;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
