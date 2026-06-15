import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type { SharePermission } from '../constants/notion.enums';
import { Page } from './page.entity';

@Entity('page_share_links')
@Index('idx_page_share_token', ['shareToken'], { unique: true })
export class PageShareLink {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'page_id', type: 'uuid', unique: true })
  pageId!: string;

  @Column({ name: 'share_token', type: 'varchar', length: 64 })
  shareToken!: string;

  @Column({ name: 'is_enabled', default: true })
  isEnabled!: boolean;

  @Column({ type: 'varchar', length: 16, default: 'view' })
  permission!: SharePermission;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt!: Date | null;

  @Column({ name: 'created_by', type: 'uuid' })
  createdBy!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @ManyToOne(() => Page, (p) => p.shareLinks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'page_id' })
  page!: Page;
}
