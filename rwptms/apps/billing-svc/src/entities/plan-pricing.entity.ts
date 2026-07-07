import {
  Column,
  CreateDateColumn,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { Plan } from './plan.entity';

export type BillingInterval = 'monthly' | 'annual';

@Entity('plan_pricing')
@Index(['planId', 'interval', 'currency'], { unique: true })
export class PlanPricing {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'plan_id' })
  planId!: string;

  @Column({ type: 'varchar', length: 10 })
  interval!: BillingInterval;

  @Column({ name: 'price_per_seat', type: 'numeric', precision: 10, scale: 2 })
  pricePerSeat!: string;

  @Column({ length: 3, default: 'usd' })
  currency!: string;

  @Column({ name: 'stripe_price_id', type: 'varchar', length: 120, nullable: true })
  stripePriceId!: string | null;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Plan, (p) => p.pricings, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'plan_id' })
  plan!: Plan;
}
