import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const PRODUCTIVITY_PRIVACY_MODES = ['full', 'aggregate', 'off'] as const;
export type ProductivityPrivacyMode =
  (typeof PRODUCTIVITY_PRIVACY_MODES)[number];

@Entity('productivity_privacy_settings')
@Index(['organizationId'], { unique: true })
export class ProductivityPrivacySetting {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20, default: 'full' })
  mode!: ProductivityPrivacyMode;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
