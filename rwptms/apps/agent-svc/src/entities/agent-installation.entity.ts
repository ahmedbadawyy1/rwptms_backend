import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

export const PLATFORM_VALUES = ['windows', 'macos', 'linux'] as const;
export type Platform = (typeof PLATFORM_VALUES)[number];

@Entity('agent_installations')
@Index(['userId', 'hostname'])
@Check(`"platform" IN ('windows', 'macos', 'linux')`)
export class AgentInstallation {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ type: 'varchar', length: 20 })
  platform!: Platform;

  @Column({
    name: 'agent_version',
    type: 'varchar',
    length: 50,
    nullable: true,
  })
  agentVersion!: string | null;

  @Column({ type: 'varchar', length: 255 })
  hostname!: string;

  @Column({ name: 'first_seen_at', type: 'timestamptz' })
  firstSeenAt!: Date;

  @Column({ name: 'last_seen_at', type: 'timestamptz' })
  lastSeenAt!: Date;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive!: boolean;

  @Column({
    name: 'signing_key_hash',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  signingKeyHash!: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
