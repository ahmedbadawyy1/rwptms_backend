import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { RefreshToken } from './refresh-token.entity.js';
import type { MfaSecret } from './mfa-secret.entity.js';
import type { PasswordResetToken } from './password-reset-token.entity.js';

export enum AuthUserStatus {
  ACTIVE = 'active',
  INVITED = 'invited',
  SUSPENDED = 'suspended',
  INACTIVE = 'inactive',
  LOCKED_TEMP = 'locked_temp',
}

@Entity('auth_users')
export class AuthUser {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ unique: true })
  email!: string;

  @Column({ name: 'password_hash' })
  passwordHash!: string;

  @Column({
    type: 'varchar',
    length: 20,
    default: AuthUserStatus.INVITED,
  })
  status!: AuthUserStatus;

  @Column({ name: 'mfa_enabled', default: false })
  mfaEnabled!: boolean;

  @Column({ name: 'mfa_secret', type: 'varchar', nullable: true })
  mfaSecret!: string | null;

  @Column({ name: 'failed_login_attempts', default: 0 })
  failedLoginAttempts!: number;

  @Column({ name: 'locked_until', type: 'timestamptz', nullable: true })
  lockedUntil!: Date | null;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt!: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @OneToMany('RefreshToken', 'user')
  refreshTokens!: RefreshToken[];

  @OneToMany('MfaSecret', 'user')
  mfaSecrets!: MfaSecret[];

  @OneToMany('PasswordResetToken', 'user')
  passwordResetTokens!: PasswordResetToken[];
}
