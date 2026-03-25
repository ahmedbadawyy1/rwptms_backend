import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('organizations')
export class Organization {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 255 })
  name!: string;

  @Column({ unique: true, type: 'varchar', length: 255 })
  slug!: string;

  @Column({ name: 'logo_url', type: 'varchar', length: 512, nullable: true })
  logoUrl!: string | null;

  @Column({ type: 'varchar', default: 'starter', length: 50 })
  plan!: string;

  @Column({ name: 'max_users', default: 10 })
  maxUsers!: number;

  @Column({ type: 'varchar', default: 'UTC', length: 50 })
  timezone!: string;

  @Column({ name: 'work_start_time', type: 'time', default: '09:00' })
  workStartTime!: string;

  @Column({ name: 'work_end_time', type: 'time', default: '17:00' })
  workEndTime!: string;

  @Column({
    name: 'work_days',
    type: 'varchar',
    default: '1,2,3,4,5',
    length: 50,
  })
  workDays!: string;

  @Column({ name: 'is_active', default: true })
  isActive!: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
