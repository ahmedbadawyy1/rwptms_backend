import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('productivity_targets')
@Index(['organizationId', 'userId', 'isActive'])
@Index(['organizationId', 'teamId', 'isActive'])
export class ProductivityTarget {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'user_id', type: 'uuid', nullable: true })
  userId!: string | null;

  @Column({ name: 'team_id', type: 'uuid', nullable: true })
  teamId!: string | null;

  @Column({ type: 'varchar', length: 20, default: 'day' })
  period!: 'day' | 'week';

  @Column({
    name: 'expected_story_points',
    type: 'decimal',
    precision: 10,
    scale: 2,
    nullable: true,
  })
  expectedStoryPoints!: string | null;

  @Column({ name: 'expected_tasks', type: 'int', nullable: true })
  expectedTasks!: number | null;

  @Column({ name: 'effective_from', type: 'date', nullable: true })
  effectiveFrom!: string | null;

  @Column({ name: 'effective_to', type: 'date', nullable: true })
  effectiveTo!: string | null;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
