import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('org_addon_purchases')
export class OrgAddonPurchase {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ length: 80 })
  metric!: string;

  @Column({ name: 'quantity_added', type: 'numeric', precision: 14, scale: 4 })
  quantityAdded!: string;

  @Column({ name: 'stripe_payment_intent_id', type: 'varchar', length: 120, nullable: true })
  stripePaymentIntentId!: string | null;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
