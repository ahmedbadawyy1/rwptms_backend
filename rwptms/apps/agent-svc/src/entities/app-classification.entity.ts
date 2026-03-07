import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { AppCategory } from './activity-log.entity.js';

@Entity('app_classifications')
@Index(['organizationId', 'appName'], { unique: true })
export class AppClassification {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid', nullable: true })
  organizationId!: string | null;

  @Column({ name: 'app_name', type: 'varchar', length: 255 })
  appName!: string;

  @Column({ type: 'varchar', length: 30 })
  category!: AppCategory;

  @Column({ name: 'is_global', type: 'boolean', default: false })
  isGlobal!: boolean;

  @Column({ name: 'created_by', type: 'uuid', nullable: true })
  createdBy!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
