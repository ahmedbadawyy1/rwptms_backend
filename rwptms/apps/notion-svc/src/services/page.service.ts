import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Page } from '../entities';
import {
  PAGE_KINDS,
  type PageKind,
  defaultTodoListMetadata,
} from '../constants/notion.enums';
import { BlockService } from './block.service';
import { PermissionService } from './permission.service';

@Injectable()
export class PageService {
  constructor(
    @InjectRepository(Page)
    private readonly pageRepo: Repository<Page>,
    private readonly blockService: BlockService,
    private readonly permissionService: PermissionService,
  ) {}

  private validatePageKind(kind: string): asserts kind is PageKind {
    if (!PAGE_KINDS.includes(kind as PageKind)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Invalid page kind: ${kind}`,
      });
    }
  }

  private async assertNoCycle(
    pageId: string,
    newParentId: string | null,
  ): Promise<void> {
    if (!newParentId) return;
    if (newParentId === pageId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Page cannot be its own parent',
      });
    }
    let current: string | null = newParentId;
    const visited = new Set<string>();
    while (current) {
      if (current === pageId) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message: 'Circular page parent chain',
        });
      }
      if (visited.has(current)) break;
      visited.add(current);
      const parent = await this.pageRepo.findOne({
        where: { id: current, deletedAt: IsNull() },
        select: ['id', 'parentId'],
      });
      current = parent?.parentId ?? null;
    }
  }

  async listPages(
    userId: string,
    orgId: string,
    filters: { parentId?: string | null; kind?: string; archived?: boolean },
  ) {
    const qb = this.pageRepo
      .createQueryBuilder('p')
      .where('p.organization_id = :orgId', { orgId })
      .andWhere('p.deleted_at IS NULL')
      .andWhere(
        '(p.owner_id = :userId OR EXISTS (SELECT 1 FROM page_collaborators c WHERE c.page_id = p.id AND c.user_id = :userId))',
        { userId },
      );

    if (filters.parentId === null || filters.parentId === undefined) {
      if (filters.parentId === null) {
        qb.andWhere('p.parent_id IS NULL');
      }
    } else {
      qb.andWhere('p.parent_id = :parentId', { parentId: filters.parentId });
    }
    if (filters.kind) {
      this.validatePageKind(filters.kind);
      qb.andWhere('p.page_kind = :kind', { kind: filters.kind });
    }
    if (filters.archived === false) {
      qb.andWhere('p.is_archived = false');
    }

    const pages = await qb
      .orderBy('p.sort_order', 'ASC')
      .addOrderBy('p.created_at', 'ASC')
      .getMany();

    return pages.map((p) => this.toSummary(p));
  }

  async createPage(
    userId: string,
    orgId: string,
    data: {
      title: string;
      pageKind: string;
      parentId?: string | null;
      icon?: string | null;
      metadata?: Record<string, unknown>;
      sortOrder?: number;
    },
  ) {
    this.validatePageKind(data.pageKind);
    if (data.parentId) {
      await this.permissionService.assertPageAccess(
        data.parentId,
        userId,
        orgId,
        'view',
      );
    }

    let metadata = data.metadata ?? {};
    if (data.pageKind === 'todo_list' && !metadata.kanban) {
      metadata = { ...defaultTodoListMetadata(), ...metadata };
    }

    const page = this.pageRepo.create({
      organizationId: orgId,
      ownerId: userId,
      createdBy: userId,
      title: data.title,
      pageKind: data.pageKind,
      parentId: data.parentId ?? null,
      icon: data.icon ?? null,
      metadata,
      sortOrder: data.sortOrder ?? 0,
    });
    const saved = await this.pageRepo.save(page);
    return this.toSummary(saved);
  }

  async getPageDetail(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertPageAccess(pageId, userId, orgId, 'view');
    const page = await this.pageRepo.findOne({
      where: { id: pageId, organizationId: orgId, deletedAt: IsNull() },
    });
    if (!page) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Page not found' });
    }
    const blocks = await this.blockService.listByPage(pageId);
    const children = await this.pageRepo.find({
      where: { parentId: pageId, deletedAt: IsNull() },
      order: { sortOrder: 'ASC', createdAt: 'ASC' },
    });
    const progress =
      page.pageKind === 'todo_list'
        ? this.blockService.computeTodoProgress(blocks)
        : undefined;

    return {
      page: {
        ...this.toSummary(page),
        metadata: page.metadata,
        progress,
      },
      blocks: this.blockService.buildTree(blocks),
      children: children.map((c) => this.toSummary(c)),
    };
  }

  async getKanban(pageId: string, userId: string, orgId: string) {
    const page = await this.permissionService.assertPageAccess(
      pageId,
      userId,
      orgId,
      'view',
    );
    if (page.pageKind !== 'todo_list') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Kanban view is only available for todo_list pages',
      });
    }
    const blocks = await this.blockService.listByPage(pageId);
    return this.blockService.buildKanbanView(page, blocks);
  }

  async updatePage(
    pageId: string,
    userId: string,
    orgId: string,
    patch: {
      title?: string;
      icon?: string | null;
      parentId?: string | null;
      sortOrder?: number;
      pageKind?: string;
      metadata?: Record<string, unknown>;
      isArchived?: boolean;
    },
    minRole: 'view' | 'edit' | 'owner' = 'edit',
  ) {
    const page = await this.permissionService.assertPageAccess(
      pageId,
      userId,
      orgId,
      minRole,
    );
    if (patch.parentId !== undefined) {
      await this.assertNoCycle(pageId, patch.parentId);
      if (patch.parentId) {
        await this.permissionService.assertPageAccess(
          patch.parentId,
          userId,
          orgId,
          'view',
        );
      }
      page.parentId = patch.parentId;
    }
    if (patch.title !== undefined) page.title = patch.title;
    if (patch.icon !== undefined) page.icon = patch.icon;
    if (patch.sortOrder !== undefined) page.sortOrder = patch.sortOrder;
    if (patch.pageKind !== undefined) {
      this.validatePageKind(patch.pageKind);
      page.pageKind = patch.pageKind;
    }
    if (patch.metadata !== undefined) {
      page.metadata = { ...page.metadata, ...patch.metadata };
    }
    if (patch.isArchived !== undefined) page.isArchived = patch.isArchived;
    const saved = await this.pageRepo.save(page);
    return this.toSummary(saved);
  }

  async assertCanEdit(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertPageAccess(pageId, userId, orgId, 'edit');
  }

  async deletePage(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertOwner(pageId, userId, orgId);
    await this.pageRepo.update(pageId, { deletedAt: new Date() });
    return { deleted: true };
  }

  async reorderPages(
    userId: string,
    orgId: string,
    items: Array<{ id: string; parentId?: string | null; sortOrder: number }>,
  ) {
    for (const item of items) {
      const page = await this.permissionService.assertPageAccess(
        item.id,
        userId,
        orgId,
        'edit',
      );
      if (item.parentId !== undefined) {
        await this.assertNoCycle(item.id, item.parentId);
        page.parentId = item.parentId;
      }
      page.sortOrder = item.sortOrder;
      await this.pageRepo.save(page);
    }
    return { updated: items.length };
  }

  toSummary(page: Page) {
    return {
      id: page.id,
      title: page.title,
      pageKind: page.pageKind,
      parentId: page.parentId,
      icon: page.icon,
      sortOrder: page.sortOrder,
      isArchived: page.isArchived,
      ownerId: page.ownerId,
      updatedAt: page.updatedAt,
      createdAt: page.createdAt,
    };
  }

  toPublicPage(page: Page, blocks: ReturnType<BlockService['buildTree']>) {
    const docType =
      page.pageKind === 'doc'
        ? (page.metadata?.docType as string | undefined)
        : undefined;
    return {
      title: page.title,
      pageKind: page.pageKind,
      docType,
      icon: page.icon,
      metadata:
        page.pageKind === 'todo_list'
          ? { view: page.metadata?.view, kanban: page.metadata?.kanban }
          : undefined,
      updatedAt: page.updatedAt,
      blocks,
    };
  }
}
