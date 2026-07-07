import {
  Column,
  Entity,
  ManyToOne,
  PrimaryGeneratedColumn,
  JoinColumn,
  Index,
} from 'typeorm';
import { Plan } from './plan.entity';
import { Feature } from './feature.entity';

@Entity('plan_features')
@Index(['planId', 'featureId'], { unique: true })
export class PlanFeature {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'plan_id' })
  planId!: string;

  @Column({ name: 'feature_id' })
  featureId!: string;

  @Column({ default: true })
  enabled!: boolean;

  @Column({ name: 'limit_value', type: 'int', nullable: true })
  limitValue!: number | null;

  @Column({ name: 'limit_unit', type: 'varchar', length: 30, nullable: true })
  limitUnit!: string | null;

  @Column({ name: 'overage_policy', length: 20, default: 'block' })
  overagePolicy!: 'block' | 'warn' | 'allow';

  @ManyToOne(() => Plan, (p) => p.planFeatures, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'plan_id' })
  plan!: Plan;

  @ManyToOne(() => Feature, (f) => f.planFeatures, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'feature_id' })
  feature!: Feature;
}
