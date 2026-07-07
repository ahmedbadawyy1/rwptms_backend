import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('idp_connections')
@Index(['orgId'], { unique: true })
export class IdpConnection {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ type: 'varchar', length: 10, default: 'oidc' })
  protocol!: 'oidc' | 'saml';

  @Column({ default: false })
  enabled!: boolean;

  @Column({ name: 'issuer_url', type: 'varchar', length: 512, nullable: true })
  issuerUrl!: string | null;

  @Column({ name: 'client_id', type: 'varchar', length: 255, nullable: true })
  clientId!: string | null;

  @Column({ name: 'client_secret_enc', type: 'text', nullable: true })
  clientSecretEnc!: string | null;

  @Column({ name: 'metadata_url', type: 'varchar', length: 512, nullable: true })
  metadataUrl!: string | null;

  @Column({ name: 'entity_id', type: 'varchar', length: 512, nullable: true })
  entityId!: string | null;

  @Column({ name: 'acs_url', type: 'varchar', length: 512, nullable: true })
  acsUrl!: string | null;

  @Column({ type: 'text', nullable: true })
  certificate!: string | null;

  @Column({ type: 'jsonb', nullable: true })
  groupMapping!: Record<string, string> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
