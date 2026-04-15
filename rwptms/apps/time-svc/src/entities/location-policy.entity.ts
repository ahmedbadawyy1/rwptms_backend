import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const LOCATION_VALIDATION_STATUS = [
  'not_required',
  'validated',
  'rejected',
  'override',
] as const;
export type LocationValidationStatus =
  (typeof LOCATION_VALIDATION_STATUS)[number];

@Entity('location_policies')
@Index(['organizationId', 'userId', 'isActive'])
@Index(['organizationId', 'teamId', 'isActive'])
export class LocationPolicy {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'team_id', type: 'uuid', nullable: true })
  teamId!: string | null;

  @Column({
    name: 'allowed_location_lat',
    type: 'decimal',
    precision: 10,
    scale: 7,
  })
  allowedLocationLat!: string;

  @Column({
    name: 'allowed_location_lng',
    type: 'decimal',
    precision: 10,
    scale: 7,
  })
  allowedLocationLng!: string;

  @Column({
    name: 'allowed_radius_km',
    type: 'decimal',
    precision: 8,
    scale: 3,
    default: 2,
  })
  allowedRadiusKm!: string;

  @Column({ name: 'enforce_on_checkin', type: 'boolean', default: true })
  enforceOnCheckin!: boolean;

  @Column({ name: 'enforce_on_checkout', type: 'boolean', default: false })
  enforceOnCheckout!: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
