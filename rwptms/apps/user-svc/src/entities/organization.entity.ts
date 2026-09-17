import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('organizations')
export class Organization {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ unique: true, type: 'varchar', length: 255 })
  slug!: string;

  @Column({ name: 'logo_url', type: 'varchar', length: 512, nullable: true })
  logoUrl!: string | null;

  @Column({ type: 'varchar', default: 'starter', length: 50 })
  plan!: string;

  @Column({ name: 'max_users', default: 10 })
  maxUsers!: number;

  @Column({ type: 'varchar', default: 'UTC', length: 50 })
  timezone!: string;

  @Column({ name: 'work_start_time', type: 'time', default: '09:00' })
  workStartTime!: string;

  @Column({ name: 'work_end_time', type: 'time', default: '17:00' })
  workEndTime!: string;

  @Column({
    name: 'work_days',
    type: 'varchar',
    default: '1,2,3,4,5',
    length: 50,
  })
  workDays!: string;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  /**
   * Tenancy tier: 'shared' (default), 'dedicated_schema', 'dedicated_instance', 'on_prem'.
   * Enterprise customers get 'dedicated_instance' for full DB isolation.
   */
  @Column({ name: 'tenant_tier', type: 'varchar', length: 30, default: 'shared' })
  tenantTier!: string;

  /**
   * Points to a named connection string for dedicated-instance Enterprise orgs.
   * Stored as a key (e.g. 'enterprise_str') resolved at runtime from ENTERPRISE_DB_CONNECTIONS env.
   * Null for shared-tier orgs.
   */
  @Column({ name: 'db_connection_key', type: 'varchar', length: 100, nullable: true })
  dbConnectionKey!: string | null;

  /** Optional custom domain for white-label Enterprise workspaces (e.g. portal.str-corp.com). */
  @Column({ name: 'custom_domain', type: 'varchar', length: 255, nullable: true })
  customDomain!: string | null;

  @Column({ name: 'terms_accepted_at', type: 'timestamptz', nullable: true })
  termsAcceptedAt!: Date | null;

  @Column({ name: 'terms_version', type: 'varchar', length: 20, nullable: true })
  termsVersion!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  branding!: Record<string, unknown> | null;

  @Column({ name: 'legal_hold', default: false })
  legalHold!: boolean;

  /** When true, portal check-in is blocked unless the desktop agent is sending heartbeats. */
  @Column({ name: 'require_agent_for_checkin', type: 'boolean', default: false })
  requireAgentForCheckin!: boolean;

  /** When true, stopping/quitting the desktop agent auto-checks out an open work session. */
  @Column({ name: 'auto_checkout_on_agent_stop', type: 'boolean', default: false })
  autoCheckoutOnAgentStop!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
