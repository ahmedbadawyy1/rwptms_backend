import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  JoinColumn,
} from 'typeorm';
import { Plan } from './plan.entity';

export type OfferType =
  | 'percent_off'
  | 'fixed_amount_off'
  | 'extended_trial'
  | 'annual_bonus'
  | 'coupon_code';

@Entity('plan_offers')
export class PlanOffer {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'plan_id' })
  planId!: string;

  @Column({ length: 150 })
  name!: string;

  @Column({ type: 'text', nullable: true })
  description!: string | null;

  @Column({ name: 'offer_type', length: 30 })
  offerType!: OfferType;

  @Column({ name: 'discount_percent', type: 'numeric', precision: 5, scale: 2, nullable: true })
  discountPercent!: string | null;

  @Column({ name: 'discount_amount', type: 'numeric', precision: 10, scale: 2, nullable: true })
  discountAmount!: string | null;

  @Column({ name: 'coupon_code', type: 'varchar', length: 80, nullable: true, unique: true })
  couponCode!: string | null;

  @Column({ name: 'duration_months', type: 'int', nullable: true })
  durationMonths!: number | null;

  @Column({ name: 'trial_days_override', type: 'int', nullable: true })
  trialDaysOverride!: number | null;

  @Column({ name: 'valid_from', type: 'timestamptz', nullable: true })
  validFrom!: Date | null;

  @Column({ name: 'valid_until', type: 'timestamptz', nullable: true })
  validUntil!: Date | null;

  @Column({ name: 'max_redemptions', type: 'int', nullable: true })
  maxRedemptions!: number | null;

  @Column({ name: 'redemptions_used', default: 0 })
  redemptionsUsed!: number;

  @Column({ name: 'is_public', default: true })
  isPublic!: boolean;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @Column({ name: 'stripe_coupon_id', type: 'varchar', length: 120, nullable: true })
  stripeCouponId!: string | null;

  /** If set, this offer is private to one org (Enterprise sales deal). */
  @Column({ name: 'org_id', type: 'uuid', nullable: true })
  orgId!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Plan, (p) => p.offers, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'plan_id' })
  plan!: Plan;
}
