import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('platform_audit_events')
export class PlatformAuditEvent {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  /** The platform operator who performed this action. */
  @Column({ name: 'operator_id', type: 'uuid' })
  operatorId!: string;

  @Column({ name: 'operator_email', type: 'varchar', length: 255 })
  operatorEmail!: string;

  /**
   * Semantic action name, e.g. "tenant.subscription.override",
   * "tenant.status.deactivate", "tenant.provision".
   */
  @Column({ type: 'varchar', length: 100 })
  action!: string;

  /** Target customer org — null for platform-level actions (e.g. plan changes). */
  @Column({ name: 'target_org_id', type: 'uuid', nullable: true })
  targetOrgId!: string | null;

  @Column({ name: 'resource_type', type: 'varchar', length: 100, nullable: true })
  resourceType!: string | null;

  @Column({ name: 'resource_id', type: 'varchar', length: 255, nullable: true })
  resourceId!: string | null;

  /** Sanitised snapshot before the change. */
  @Column({ name: 'old_values', type: 'jsonb', nullable: true })
  oldValues!: Record<string, unknown> | null;

  /** Sanitised snapshot after the change. */
  @Column({ name: 'new_values', type: 'jsonb', nullable: true })
  newValues!: Record<string, unknown> | null;

  @Column({ name: 'ip_address', type: 'varchar', length: 45, nullable: true })
  ipAddress!: string | null;

  @Column({ name: 'user_agent', type: 'text', nullable: true })
  userAgent!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
