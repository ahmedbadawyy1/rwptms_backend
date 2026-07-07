import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Plan } from './plan.entity';
import type { BillingInterval } from './plan-pricing.entity';

export type SubscriptionStatus =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'canceled'
  | 'unpaid'
  | 'paused';

@Entity('org_subscriptions')
@Index(['orgId'], { unique: true })
export class OrgSubscription {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id' })
  orgId!: string;

  @Column({ name: 'plan_id' })
  planId!: string;

  @Column({ name: 'billing_interval', type: 'varchar', length: 10, default: 'monthly' })
  billingInterval!: BillingInterval;

  @Column({ name: 'price_per_seat', type: 'numeric', precision: 10, scale: 2, default: '0' })
  pricePerSeat!: string;

  /** Enterprise override — null means use plan_pricing */
  @Column({ name: 'custom_price_per_seat', type: 'numeric', precision: 10, scale: 2, nullable: true })
  customPricePerSeat!: string | null;

  @Column({ name: 'applied_offer_id', type: 'uuid', nullable: true })
  appliedOfferId!: string | null;

  @Column({ name: 'status', length: 20, default: 'active' })
  status!: SubscriptionStatus;

  @Column({ name: 'stripe_customer_id', type: 'varchar', length: 120, nullable: true })
  stripeCustomerId!: string | null;

  @Column({ name: 'stripe_subscription_id', type: 'varchar', length: 120, nullable: true })
  stripeSubscriptionId!: string | null;

  @Column({ name: 'seats_purchased', default: 1 })
  seatsPurchased!: number;

  @Column({ name: 'seats_used', default: 1 })
  seatsUsed!: number;

  @Column({ name: 'billing_email', type: 'varchar', length: 255, nullable: true })
  billingEmail!: string | null;

  @Column({ name: 'current_period_start', type: 'timestamptz', nullable: true })
  currentPeriodStart!: Date | null;

  @Column({ name: 'current_period_end', type: 'timestamptz', nullable: true })
  currentPeriodEnd!: Date | null;

  @Column({ name: 'trial_ends_at', type: 'timestamptz', nullable: true })
  trialEndsAt!: Date | null;

  @Column({ name: 'canceled_at', type: 'timestamptz', nullable: true })
  canceledAt!: Date | null;

  @Column({ name: 'plan_version', default: 1 })
  planVersion!: number;

  @Column({ name: 'pending_plan_id', type: 'uuid', nullable: true })
  pendingPlanId!: string | null;

  @Column({ name: 'pending_plan_effective_at', type: 'timestamptz', nullable: true })
  pendingPlanEffectiveAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Plan, (p) => p.subscriptions)
  @JoinColumn({ name: 'plan_id' })
  plan!: Plan;
}
