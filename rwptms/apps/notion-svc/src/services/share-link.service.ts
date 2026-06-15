import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { randomBytes } from 'crypto';
import { PageShareLink } from '../entities';
import { BlockService } from './block.service';
import { PageService } from './page.service';
import { PermissionService } from './permission.service';

@Injectable()
export class ShareLinkService {
  constructor(
    @InjectRepository(PageShareLink)
    private readonly shareRepo: Repository<PageShareLink>,
    private readonly permissionService: PermissionService,
    private readonly pageService: PageService,
    private readonly blockService: BlockService,
  ) {}

  private generateToken(): string {
    return randomBytes(16).toString('base64url');
  }

  async createOrRotate(
    pageId: string,
    userId: string,
    orgId: string,
    expiresAt?: string | null,
  ) {
    await this.permissionService.assertOwner(pageId, userId, orgId);
    let link = await this.shareRepo.findOne({ where: { pageId } });
    if (link) {
      link.shareToken = this.generateToken();
      link.isEnabled = true;
      link.expiresAt = expiresAt ? new Date(expiresAt) : null;
      link.createdBy = userId;
    } else {
      link = this.shareRepo.create({
        pageId,
        shareToken: this.generateToken(),
        isEnabled: true,
        permission: 'view',
        expiresAt: expiresAt ? new Date(expiresAt) : null,
        createdBy: userId,
      });
    }
    const saved = await this.shareRepo.save(link);
    return {
      shareToken: saved.shareToken,
      isEnabled: saved.isEnabled,
      expiresAt: saved.expiresAt,
    };
  }

  async update(
    pageId: string,
    userId: string,
    orgId: string,
    patch: { isEnabled?: boolean; expiresAt?: string | null },
  ) {
    await this.permissionService.assertOwner(pageId, userId, orgId);
    const link = await this.shareRepo.findOne({ where: { pageId } });
    if (!link) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Share link not found',
      });
    }
    if (patch.isEnabled !== undefined) link.isEnabled = patch.isEnabled;
    if (patch.expiresAt !== undefined) {
      link.expiresAt = patch.expiresAt ? new Date(patch.expiresAt) : null;
    }
    const saved = await this.shareRepo.save(link);
    return {
      shareToken: saved.shareToken,
      isEnabled: saved.isEnabled,
      expiresAt: saved.expiresAt,
    };
  }

  async revoke(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertOwner(pageId, userId, orgId);
    await this.shareRepo.delete({ pageId });
    return { revoked: true };
  }

  async getByPage(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertOwner(pageId, userId, orgId);
    const link = await this.shareRepo.findOne({ where: { pageId } });
    if (!link) return null;
    return {
      shareToken: link.shareToken,
      isEnabled: link.isEnabled,
      expiresAt: link.expiresAt,
    };
  }

  async getPublicByToken(shareToken: string) {
    const link = await this.shareRepo.findOne({
      where: { shareToken, isEnabled: true },
      relations: ['page'],
    });
    if (!link || !link.page || link.page.deletedAt) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Shared page not found',
      });
    }
    if (link.expiresAt && link.expiresAt < new Date()) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Share link expired',
      });
    }
    const blocks = await this.blockService.listByPage(link.pageId);
    return this.pageService.toPublicPage(
      link.page,
      this.blockService.buildTree(blocks),
    );
  }
}
