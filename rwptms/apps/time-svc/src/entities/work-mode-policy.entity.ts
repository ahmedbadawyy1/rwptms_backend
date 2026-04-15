import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

export const WORK_MODE_VALUES = ['office', 'remote', 'hybrid'] as const;
export type WorkMode = (typeof WORK_MODE_VALUES)[number];

@Entity('work_mode_policies')
@Index(['organizationId', 'userId', 'isActive'])
@Index(['organizationId', 'teamId', 'isActive'])
export class WorkModePolicy {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ type: 'varchar', length: 20 })
  mode!: WorkMode;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'team_id', type: 'uuid', nullable: true })
  teamId!: string | null;

  @Column({ name: 'strict_location', type: 'boolean', default: false })
  strictLocation!: boolean;

  @Column({ name: 'strict_tracking', type: 'boolean', default: true })
  strictTracking!: boolean;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
