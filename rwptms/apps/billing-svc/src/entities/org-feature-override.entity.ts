import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('org_feature_overrides')
@Index(['orgId', 'featureKey'], { unique: true })
export class OrgFeatureOverride {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id' })
  orgId!: string;

  @Column({ name: 'feature_key', length: 100 })
  featureKey!: string;

  @Column({ default: true })
  enabled!: boolean;

  @Column({ name: 'limit_value', type: 'int', nullable: true })
  limitValue!: number | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
