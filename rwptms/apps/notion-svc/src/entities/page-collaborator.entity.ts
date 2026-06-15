import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { CollaboratorPermission } from '../constants/notion.enums';
import { Page } from './page.entity';

@Entity('page_collaborators')
@Index('idx_page_collab_unique', ['pageId', 'userId'], { unique: true })
export class PageCollaborator {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'page_id', type: 'uuid' })
  pageId!: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId!: string;

  @Column({ type: 'varchar', length: 16 })
  permission!: CollaboratorPermission;

  @Column({ name: 'invited_by', type: 'uuid' })
  invitedBy!: string;

  @Column({ name: 'invited_at', type: 'timestamptz', default: () => 'now()' })
  invitedAt!: Date;

  @ManyToOne(() => Page, (p) => p.collaborators, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'page_id' })
  page!: Page;
}
