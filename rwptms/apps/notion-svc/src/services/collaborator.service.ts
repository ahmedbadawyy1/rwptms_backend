import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { PageCollaborator } from '../entities';
import {
  COLLABORATOR_PERMISSIONS,
  type CollaboratorPermission,
} from '../constants/notion.enums';
import { PermissionService } from './permission.service';

@Injectable()
export class CollaboratorService {
  constructor(
    @InjectRepository(PageCollaborator)
    private readonly collabRepo: Repository<PageCollaborator>,
    private readonly permissionService: PermissionService,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private validatePermission(p: string): asserts p is CollaboratorPermission {
    if (!COLLABORATOR_PERMISSIONS.includes(p as CollaboratorPermission)) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: `Invalid permission: ${p}`,
      });
    }
  }

  async list(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertPageAccess(pageId, userId, orgId, 'view');
    const rows = await this.collabRepo.find({
      where: { pageId },
      order: { invitedAt: 'ASC' },
    });
    return rows.map((r) => ({
      userId: r.userId,
      permission: r.permission,
      invitedBy: r.invitedBy,
      invitedAt: r.invitedAt,
    }));
  }

  private async resolveUserByEmail(
    email: string,
    orgId: string,
    requesterId: string,
  ) {
    const result = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_USERS, {
        userId: requesterId,
        orgId,
        search: email.toLowerCase(),
        limit: 20,
        page: 1,
      }),
    );
    const data = (result as { data?: Array<{ id: string; email: string; status: string }> })
      ?.data;
    const match = data?.find(
      (u) => u.email.toLowerCase() === email.toLowerCase() && u.status === 'active',
    );
    if (!match) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Active org member not found for this email',
      });
    }
    return match;
  }

  async invite(
    pageId: string,
    userId: string,
    orgId: string,
    email: string,
    permission: string,
  ) {
    this.validatePermission(permission);
    const page = await this.permissionService.assertOwner(pageId, userId, orgId);
    if (email.toLowerCase() === '') {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Email is required',
      });
    }

    const target = await this.resolveUserByEmail(email, orgId, userId);
    if (target.id === page.ownerId) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Page owner is already the owner',
      });
    }

    let row = await this.collabRepo.findOne({
      where: { pageId, userId: target.id },
    });
    const isNew = !row;
    if (row) {
      row.permission = permission;
      row.invitedBy = userId;
    } else {
      row = this.collabRepo.create({
        pageId,
        userId: target.id,
        permission,
        invitedBy: userId,
      });
    }
    const saved = await this.collabRepo.save(row);

    this.eventClient.emit('notion.collaborator_invited', {
      pageId,
      pageTitle: page.title,
      orgId,
      inviterUserId: userId,
      collaboratorUserId: target.id,
      permission,
      isNew,
    });

    return {
      userId: saved.userId,
      permission: saved.permission,
      invitedBy: saved.invitedBy,
      invitedAt: saved.invitedAt,
    };
  }

  async updatePermission(
    pageId: string,
    ownerUserId: string,
    orgId: string,
    collaboratorUserId: string,
    permission: string,
  ) {
    this.validatePermission(permission);
    await this.permissionService.assertOwner(pageId, ownerUserId, orgId);
    const row = await this.collabRepo.findOne({
      where: { pageId, userId: collaboratorUserId },
    });
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Collaborator not found',
      });
    }
    row.permission = permission;
    await this.collabRepo.save(row);
    return {
      userId: row.userId,
      permission: row.permission,
    };
  }

  async remove(
    pageId: string,
    ownerUserId: string,
    orgId: string,
    collaboratorUserId: string,
  ) {
    await this.permissionService.assertOwner(pageId, ownerUserId, orgId);
    await this.collabRepo.delete({ pageId, userId: collaboratorUserId });
    return { removed: true };
  }
}
