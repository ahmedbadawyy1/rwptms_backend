import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('shifts')
@Index(['organizationId', 'isActive'])
export class Shift {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'start_time', type: 'varchar', length: 5 })
  startTime!: string;

  @Column({ name: 'end_time', type: 'varchar', length: 5 })
  endTime!: string;

  @Column({ type: 'varchar', length: 64, default: 'UTC' })
  timezone!: string;

  @Column({
    name: 'expected_hours',
    type: 'decimal',
    precision: 5,
    scale: 2,
    default: 8,
  })
  expectedHours!: string;

  @Column({ name: 'grace_period_mins', type: 'int', default: 0 })
  gracePeriodMins!: number;

  // Working days of the week, 0 = Sunday ... 6 = Saturday.
  // Defaults to Mon-Fri so existing shifts behave the same as before.
  @Column({
    name: 'workdays',
    type: 'smallint',
    array: true,
    default: () => "'{1,2,3,4,5}'",
  })
  workdays!: number[];

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
