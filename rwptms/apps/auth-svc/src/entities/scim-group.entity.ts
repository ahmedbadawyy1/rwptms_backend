import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

@Entity('scim_groups')
@Index(['orgId', 'displayName'], { unique: true })
export class ScimGroup {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'org_id', type: 'uuid' })
  orgId!: string;

  @Column({ name: 'display_name', type: 'varchar', length: 200 })
  displayName!: string;

  @Column({ name: 'external_id', type: 'varchar', length: 200, nullable: true })
  externalId!: string | null;

  /** Optional workspace role applied to members (e.g. manager, member). */
  @Column({ name: 'mapped_role', type: 'varchar', length: 40, nullable: true })
  mappedRole!: string | null;

  @Column({ name: 'member_user_ids', type: 'uuid', array: true, default: '{}' })
  memberUserIds!: string[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
