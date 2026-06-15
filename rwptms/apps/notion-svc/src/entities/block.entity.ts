import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import type { BlockType } from '../constants/notion.enums';
import { Page } from './page.entity';

@Entity('blocks')
@Index('idx_blocks_page_parent_sort', ['pageId', 'parentBlockId', 'sortOrder'])
export class Block {
  @PrimaryGeneratedColumn('uuid')
  id!: string;

  @Column({ name: 'page_id', type: 'uuid' })
  pageId!: string;

  @Column({ name: 'parent_block_id', type: 'uuid', nullable: true })
  parentBlockId!: string | null;

  @Column({ type: 'varchar', length: 32 })
  type!: BlockType;

  @Column({ type: 'jsonb', default: () => "'{}'::jsonb" })
  content!: Record<string, unknown>;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder!: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;

  @ManyToOne(() => Page, (p) => p.blocks, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'page_id' })
  page!: Page;
}
