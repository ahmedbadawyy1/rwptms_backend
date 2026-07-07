import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('enterprise_licenses')
@Index(['orgId'], { unique: true })
export class EnterpriseLicense {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id' })
  orgId!: string;

  @Column({ name: 'license_key_hash', length: 255 })
  licenseKeyHash!: string;

  @Column({ name: 'plan_id' })
  planId!: string;

  @Column({ name: 'max_users', default: 50 })
  maxUsers!: number;

  @Column({ name: 'valid_from', type: 'timestamptz' })
  validFrom!: Date;

  @Column({ name: 'valid_until', type: 'timestamptz' })
  validUntil!: Date;

  /** Optional: hardware/deployment fingerprint for anti-piracy. */
  @Column({ name: 'deployment_fingerprint', type: 'text', nullable: true })
  deploymentFingerprint!: string | null;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
