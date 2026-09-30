import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { TaskioIdentityProvider } from '../constants/meeting.enums';

@Entity('taskio_identities')
@Index('uq_taskio_identities_provider_subject', ['provider', 'providerSubject'], {
  unique: true,
})
@Index('idx_taskio_identities_workspace_user', ['workspaceUserId'])
export class TaskioIdentity {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 20 })
  provider!: TaskioIdentityProvider;

  /** Stable IdP subject (e.g. Google `sub`) or workspace user id for LOCAL. */
  @Column({ name: 'provider_subject', type: 'varchar', length: 255 })
  providerSubject!: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email!: string | null;

  @Column({ name: 'display_name', type: 'varchar', length: 255, nullable: true })
  displayName!: string | null;

  @Column({ name: 'avatar_url', type: 'text', nullable: true })
  avatarUrl!: string | null;

  @Column({ name: 'workspace_user_id', type: 'uuid', nullable: true })
  workspaceUserId!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
