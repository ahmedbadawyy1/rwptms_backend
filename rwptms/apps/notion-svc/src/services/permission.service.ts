import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Page, PageCollaborator } from '../entities';
import type { CollaboratorPermission } from '../constants/notion.enums';

export type ResolvedPageRole = 'owner' | CollaboratorPermission;

const PERMISSION_RANK: Record<ResolvedPageRole, number> = {
  owner: 4,
  edit: 3,
  comment: 2,
  view: 1,
};

@Injectable()
export class PermissionService {
  constructor(
    @InjectRepository(Page)
    private readonly pageRepo: Repository<Page>,
    @InjectRepository(PageCollaborator)
    private readonly collabRepo: Repository<PageCollaborator>,
  ) {}

  async resolveRole(
    pageId: string,
    userId: string,
    orgId: string,
  ): Promise<ResolvedPageRole | null> {
    const page = await this.pageRepo.findOne({
      where: { id: pageId, organizationId: orgId, deletedAt: IsNull() },
    });
    if (!page) return null;
    if (page.ownerId === userId) return 'owner';
    const collab = await this.collabRepo.findOne({
      where: { pageId, userId },
    });
    return collab?.permission ?? null;
  }

  async assertPageAccess(
    pageId: string,
    userId: string,
    orgId: string,
    minRole: ResolvedPageRole,
  ): Promise<Page> {
    const page = await this.pageRepo.findOne({
      where: { id: pageId, organizationId: orgId, deletedAt: IsNull() },
    });
    if (!page) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Page not found' });
    }
    const role = await this.resolveRole(pageId, userId, orgId);
    if (!role || PERMISSION_RANK[role] < PERMISSION_RANK[minRole]) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied' });
    }
    return page;
  }

  async assertOwner(pageId: string, userId: string, orgId: string): Promise<Page> {
    return this.assertPageAccess(pageId, userId, orgId, 'owner');
  }
}
