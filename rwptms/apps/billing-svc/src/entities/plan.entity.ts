import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { PlanFeature } from './plan-feature.entity';
import { PlanPricing } from './plan-pricing.entity';
import { PlanOffer } from './plan-offer.entity';
import { OrgSubscription } from './org-subscription.entity';

export type DeploymentType = 'cloud_shared' | 'cloud_dedicated' | 'on_prem';

@Entity('plans')
export class Plan {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true, length: 80 })
  slug!: string;

  @Column({ length: 150 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ length: 200, type: 'varchar', nullable: true })
  tagline!: string | null;

  @Column({ name: 'max_users', type: 'int', nullable: true })
  maxUsers!: number | null;

  @Column({ name: 'max_projects', type: 'int', nullable: true })
  maxProjects!: number | null;

  @Column({ name: 'max_storage_gb', type: 'int', nullable: true })
  maxStorageGb!: number | null;

  @Column({ name: 'trial_days', default: 0 })
  trialDays!: number;

  @Column({ name: 'min_seats', default: 1 })
  minSeats!: number;

  @Column({ name: 'is_public', default: true })
  isPublic!: boolean;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @Column({
    name: 'deployment_type',
    type: 'varchar',
    length: 30,
    default: 'cloud_shared',
  })
  deploymentType!: DeploymentType;

  @Column({ name: 'stripe_product_id', type: 'varchar', length: 120, nullable: true })
  stripeProductId!: string | null;

  @Column({ name: 'sort_order', default: 0 })
  sortOrder!: number;

  @Column({ name: 'version', default: 1 })
  version!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany(() => PlanFeature, (pf) => pf.plan, { cascade: true })
  planFeatures!: PlanFeature[];

  @OneToMany(() => PlanPricing, (pp) => pp.plan, { cascade: true })
  pricings!: PlanPricing[];

  @OneToMany(() => PlanOffer, (po) => po.plan)
  offers!: PlanOffer[];

  @OneToMany(() => OrgSubscription, (os) => os.plan)
  subscriptions!: OrgSubscription[];
}
