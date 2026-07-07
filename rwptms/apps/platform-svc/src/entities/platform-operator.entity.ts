import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { PlatformRefreshToken } from './platform-refresh-token.entity';
import { PlatformOperatorRole } from '@rwptms/shared';

export enum PlatformOperatorStatus {
  ACTIVE = 'active',
  SUSPENDED = 'suspended',
}

export { PlatformOperatorRole };

@Entity('platform_operators')
export class PlatformOperator {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true, type: 'varchar', length: 255 })
  email!: string;

  @Column({ name: 'password_hash', type: 'varchar' })
  passwordHash!: string;

  @Column({ name: 'first_name', type: 'varchar', length: 255 })
  firstName!: string;

  @Column({ name: 'last_name', type: 'varchar', length: 255 })
  lastName!: string;

  @Column({
    type: 'varchar',
    length: 30,
    default: PlatformOperatorRole.PLATFORM_SUPPORT,
  })
  role!: PlatformOperatorRole;

  @Column({
    type: 'varchar',
    length: 20,
    default: PlatformOperatorStatus.ACTIVE,
  })
  status!: PlatformOperatorStatus;

  @Column({ name: 'mfa_enabled', type: 'boolean', default: false })
  mfaEnabled!: boolean;

  @Column({ name: 'mfa_secret', type: 'varchar', nullable: true })
  mfaSecret!: string | null;

  @Column({ name: 'failed_login_attempts', type: 'int', default: 0 })
  failedLoginAttempts!: number;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil!: Date | null;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany('PlatformRefreshToken', 'operator')
  refreshTokens!: PlatformRefreshToken[];
}
