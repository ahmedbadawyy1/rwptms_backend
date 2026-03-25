import { Check, Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

@Entity('agent_versions')
@Check(`"platform" IN ('windows', 'macos', 'linux', 'all')`)
export class AgentVersion {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ type: 'varchar', length: 50, unique: true })
  version!: string;

  @Column({ type: 'varchar', length: 20, default: 'all' })
  platform!: string;

  @Column({ name: 'release_notes', type: 'text', nullable: true })
  releaseNotes!: string | null;

  @Column({
    name: 'download_url',
    type: 'varchar',
    length: 512,
    nullable: true,
  })
  downloadUrl!: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  checksum!: string | null;

  @Column({ name: 'is_mandatory', type: 'boolean', default: false })
  isMandatory!: boolean;

  @Column({ name: 'released_at', type: 'timestamptz', default: () => 'now()' })
  releasedAt!: Date;
}
