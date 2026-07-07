import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PlanFeature } from './plan-feature.entity';

export type MeteringType = 'boolean' | 'count' | 'hours' | 'storage_gb' | 'seats';
export type DefaultLimitUnit = 'per_month' | 'per_day' | 'total' | 'concurrent';

@Entity('features')
export class Feature {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true, length: 100 })
  key!: string;

  @Column({ length: 150 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ length: 80, default: 'general' })
  category!: string;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ name: 'sort_order', default: 0 })
  sortOrder!: number;

  @Column({ name: 'metering_type', length: 30, default: 'boolean' })
  meteringType!: MeteringType;

  @Column({ name: 'default_limit_unit', length: 30, default: 'per_month' })
  defaultLimitUnit!: DefaultLimitUnit;

  @Column({ name: 'usage_metric_key', type: 'varchar', length: 100, nullable: true })
  usageMetricKey!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => PlanFeature, (pf) => pf.feature)
  planFeatures!: PlanFeature[];
}
