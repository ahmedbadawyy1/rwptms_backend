import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('oauth_clients')
@Index(['clientId'], { unique: true })
export class OAuthClient {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ type: 'varchar', length: 120 })
  name!: string;

  @Column({ name: 'client_id', type: 'varchar', length: 64 })
  clientId!: string;

  @Column({ name: 'client_secret_hash', type: 'varchar', length: 128, nullable: true })
  clientSecretHash!: string | null;

  @Column({ name: 'redirect_uris', type: 'text', array: true, default: '{}' })
  redirectUris!: string[];

  @Column({ type: 'text', array: true, default: '{}' })
  scopes!: string[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
