import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Block } from '../entities';
import {
  BLOCK_TYPES,
  type BlockType,
  defaultTodoListMetadata,
} from '../constants/notion.enums';

export interface BlockNode {
  id: string;
  type: BlockType;
  content: Record<string, unknown>;
  sortOrder: number;
  parentBlockId: string | null;
  children: BlockNode[];
}

export interface BatchSaveBlocksInput {
  upsert?: Array<{
    id?: string;
    type: BlockType;
    parentBlockId?: string | null;
    sortOrder?: number;
    content?: Record<string, unknown>;
  }>;
  delete?: string[];
  reorder?: Array<{
    id: string;
    parentBlockId?: string | null;
    sortOrder: number;
  }>;
}

@Injectable()
export class BlockService {
  constructor(
    @InjectRepository(Block)
    private readonly blockRepo: Repository<Block>,
  ) {}

  buildTree(blocks: Block[]): BlockNode[] {
    const nodes = new Map<string, BlockNode>();
    for (const b of blocks) {
      nodes.set(b.id, {
        id: b.id,
        type: b.type,
        content: b.content ?? {},
        sortOrder: b.sortOrder,
        parentBlockId: b.parentBlockId,
        children: [],
      });
    }
    const roots: BlockNode[] = [];
    for (const node of nodes.values()) {
      if (node.parentBlockId && nodes.has(node.parentBlockId)) {
        nodes.get(node.parentBlockId)!.children.push(node);
      } else {
        roots.push(node);
      }
    }
    const sortNodes = (list: BlockNode[]) => {
      list.sort((a, b) => a.sortOrder - b.sortOrder);
      for (const n of list) sortNodes(n.children);
    };
    sortNodes(roots);
    return roots;
  }

  computeTodoProgress(blocks: Block[]) {
    const todos = blocks.filter((b) => b.type === 'todo');
    const total = todos.length;
    const completed = todos.filter(
      (b) => b.content?.checked === true,
    ).length;
    const percent = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, percent };
  }

  normalizeTodoContent(content: Record<string, unknown>): Record<string, unknown> {
    const next = { ...content };
    if (next.checked === true) {
      next.status = next.status ?? 'done';
    } else if (!next.status) {
      next.status = defaultTodoListMetadata().kanban.defaultColumnId;
    }
    return next;
  }

  validateBlockType(type: string): asserts type is BlockType {
    if (!BLOCK_TYPES.includes(type as BlockType)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Invalid block type: ${type}`,
      });
    }
  }

  async listByPage(pageId: string): Promise<Block[]> {
    return this.blockRepo.find({
      where: { pageId },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
  }

  async batchSave(
    pageId: string,
    input: BatchSaveBlocksInput,
  ): Promise<Block[]> {
    if (input.delete?.length) {
      await this.blockRepo.delete(
        input.delete.map((id) => ({ id, pageId })),
      );
    }

    if (input.upsert?.length) {
      for (const item of input.upsert) {
        this.validateBlockType(item.type);
        let content = item.content ?? {};
        if (item.type === 'todo') {
          content = this.normalizeTodoContent(content);
        }
        if (item.id) {
          const existing = await this.blockRepo.findOne({
            where: { id: item.id, pageId },
          });
          if (existing) {
            existing.type = item.type;
            if (item.parentBlockId !== undefined) {
              existing.parentBlockId = item.parentBlockId ?? null;
            }
            if (item.sortOrder !== undefined) existing.sortOrder = item.sortOrder;
            existing.content = { ...existing.content, ...content };
            await this.blockRepo.save(existing);
            continue;
          }
        }
        const created = this.blockRepo.create({
          id: item.id,
          pageId,
          type: item.type,
          parentBlockId: item.parentBlockId ?? null,
          sortOrder: item.sortOrder ?? 0,
          content,
        });
        await this.blockRepo.save(created);
      }
    }

    if (input.reorder?.length) {
      for (const r of input.reorder) {
        await this.blockRepo.update(
          { id: r.id, pageId },
          {
            parentBlockId: r.parentBlockId ?? null,
            sortOrder: r.sortOrder,
          },
        );
      }
    }

    return this.listByPage(pageId);
  }

  async createBlock(
    pageId: string,
    data: {
      type: BlockType;
      parentBlockId?: string | null;
      sortOrder?: number;
      content?: Record<string, unknown>;
    },
  ): Promise<Block> {
    this.validateBlockType(data.type);
    let content = data.content ?? {};
    if (data.type === 'todo') {
      content = this.normalizeTodoContent(content);
    }
    const block = this.blockRepo.create({
      pageId,
      type: data.type,
      parentBlockId: data.parentBlockId ?? null,
      sortOrder: data.sortOrder ?? 0,
      content,
    });
    return this.blockRepo.save(block);
  }

  async updateBlock(
    pageId: string,
    blockId: string,
    patch: {
      type?: BlockType;
      parentBlockId?: string | null;
      sortOrder?: number;
      content?: Record<string, unknown>;
    },
  ): Promise<Block> {
    const block = await this.blockRepo.findOne({
      where: { id: blockId, pageId },
    });
    if (!block) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Block not found' });
    }
    if (patch.type) {
      this.validateBlockType(patch.type);
      block.type = patch.type;
    }
    if (patch.parentBlockId !== undefined) {
      block.parentBlockId = patch.parentBlockId;
    }
    if (patch.sortOrder !== undefined) block.sortOrder = patch.sortOrder;
    if (patch.content) {
      const merged = { ...block.content, ...patch.content };
      block.content =
        block.type === 'todo' ? this.normalizeTodoContent(merged) : merged;
    }
    return this.blockRepo.save(block);
  }

  async deleteBlock(pageId: string, blockId: string): Promise<void> {
    const result = await this.blockRepo.delete({ id: blockId, pageId });
    if (!result.affected) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Block not found' });
    }
  }

  buildKanbanView(
    page: { id: string; title: string; metadata: Record<string, unknown> },
    blocks: Block[],
  ) {
    const kanbanMeta =
      (page.metadata?.kanban as {
        columns?: Array<{ id: string; title: string; color?: string }>;
      }) ?? defaultTodoListMetadata().kanban;
    const columns = kanbanMeta.columns ?? defaultTodoListMetadata().kanban.columns;
    const todos = blocks.filter((b) => b.type === 'todo' && !b.parentBlockId);
    type KanbanColumn = {
      id: string;
      title: string;
      color?: string;
      tasks: Array<{
        blockId: string;
        text: string;
        checked: boolean;
        status: string;
        dueAt?: string;
        priority?: string;
        sortOrder: number;
      }>;
    };
    const columnMap = new Map<string, KanbanColumn>();
    for (const c of columns) {
      columnMap.set(c.id, {
        id: c.id,
        title: c.title,
        color: c.color,
        tasks: [],
      });
    }
    const defaultCol = defaultTodoListMetadata().kanban.defaultColumnId;
    for (const t of todos) {
      const status = String(t.content?.status ?? defaultCol);
      const col = columnMap.get(status) ?? columnMap.get(defaultCol)!;
      col.tasks.push({
        blockId: t.id,
        text: String(t.content?.text ?? ''),
        checked: t.content?.checked === true,
        status,
        dueAt: t.content?.dueAt as string | undefined,
        priority: t.content?.priority as string | undefined,
        sortOrder: t.sortOrder,
      });
    }
    for (const col of columnMap.values()) {
      col.tasks.sort((a, b) => a.sortOrder - b.sortOrder);
    }
    return {
      page: {
        id: page.id,
        title: page.title,
        metadata: page.metadata,
      },
      columns: [...columnMap.values()],
      progress: this.computeTodoProgress(blocks),
    };
  }
}
