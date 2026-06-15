import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { PageKind } from '../constants/notion.enums';
import { Block } from './block.entity';
import { PageCollaborator } from './page-collaborator.entity';
import { PageComment } from './page-comment.entity';
import { PageShareLink } from './page-share-link.entity';

@Entity('pages')
@Index('idx_pages_org_owner', ['organizationId', 'ownerId'])
@Index('idx_pages_parent_sort', ['parentId', 'sortOrder'])
export class Page {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'organization_id', type: 'uuid' })
  organizationId!: string;

  @Column({ name: 'owner_id', type: 'uuid' })
  ownerId!: string;

  @Column({ name: 'parent_id', type: 'uuid', nullable: true })
  parentId!: string | null;

  @Column({ type: 'varchar', length: 255 })
  title!: string;

  @Column({ name: 'page_kind', type: 'varchar', length: 32 })
  pageKind!: PageKind;

  @Column({ type: 'varchar', length: 32, nullable: true })
  icon!: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder!: number;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  metadata!: Record<string, unknown>;

  @Column({ name: 'is_archived', default: false })
  isArchived!: boolean;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt!: Date | null;

  @OneToMany(() => Block, (b) => b.page)
  blocks!: Block[];

  @OneToMany(() => PageShareLink, (s) => s.page)
  shareLinks!: PageShareLink[];

  @OneToMany(() => PageCollaborator, (c) => c.page)
  collaborators!: PageCollaborator[];

  @OneToMany(() => PageComment, (c) => c.page)
  comments!: PageComment[];
}
