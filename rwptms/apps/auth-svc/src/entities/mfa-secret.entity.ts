import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  OneToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { AuthUser } from './auth-user.entity';

@Entity('mfa_secrets')
export class MfaSecret {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', unique: true })
  userId!: string;

  @OneToOne(() => AuthUser, (u) => u.mfaSecrets, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: AuthUser;

  @Column({ name: 'encrypted_secret' })
  encryptedSecret!: string;

  @Column({ name: 'backup_codes', type: 'jsonb', default: [] })
  backupCodes!: string[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
