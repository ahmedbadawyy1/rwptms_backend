import { Controller } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import {
  Page,
  Block,
  PageShareLink,
  PageCollaborator,
  PageComment,
} from './entities';
import { PageService } from './services/page.service';
import { BlockService } from './services/block.service';
import { ShareLinkService } from './services/share-link.service';
import { CollaboratorService } from './services/collaborator.service';
import { CommentService } from './services/comment.service';

@Controller()
export class NotionSvcController {
  constructor(
    private readonly pageService: PageService,
    private readonly blockService: BlockService,
    private readonly shareLinkService: ShareLinkService,
    private readonly collaboratorService: CollaboratorService,
    private readonly commentService: CommentService,
    @InjectRepository(Page) private readonly pageRepo: Repository<Page>,
    @InjectRepository(Block) private readonly blockRepo: Repository<Block>,
    @InjectRepository(PageShareLink) private readonly shareLinkRepo: Repository<PageShareLink>,
    @InjectRepository(PageCollaborator) private readonly collaboratorRepo: Repository<PageCollaborator>,
    @InjectRepository(PageComment) private readonly commentRepo: Repository<PageComment>,
  ) {}

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_LIST)
  listPages(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      parentId?: string | null;
      kind?: string;
      archived?: boolean;
    },
  ) {
    return this.pageService.listPages(p.userId, p.orgId, {
      parentId: p.parentId,
      kind: p.kind,
      archived: p.archived,
    });
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_CREATE)
  createPage(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      title: string;
      pageKind: string;
      parentId?: string | null;
      icon?: string | null;
      metadata?: Record<string, unknown>;
      sortOrder?: number;
    },
  ) {
    return this.pageService.createPage(p.userId, p.orgId, p);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_GET)
  getPage(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.pageService.getPageDetail(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_KANBAN)
  getKanban(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.pageService.getKanban(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_UPDATE)
  updatePage(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      patch: Record<string, unknown>;
    },
  ) {
    return this.pageService.updatePage(
      p.pageId,
      p.userId,
      p.orgId,
      p.patch as never,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_DELETE)
  deletePage(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.pageService.deletePage(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_REORDER)
  reorderPages(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      items: Array<{ id: string; parentId?: string | null; sortOrder: number }>;
    },
  ) {
    return this.pageService.reorderPages(p.userId, p.orgId, p.items);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.BLOCK_BATCH_SAVE)
  async batchSaveBlocks(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      input: Parameters<BlockService['batchSave']>[1];
    },
  ) {
    await this.pageService.assertCanEdit(p.pageId, p.userId, p.orgId);
    const blocks = await this.blockService.batchSave(p.pageId, p.input);
    return { blocks: this.blockService.buildTree(blocks) };
  }

  @MessagePattern(NATS_PATTERNS.NOTION.BLOCK_CREATE)
  async createBlock(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      data: Parameters<BlockService['createBlock']>[1];
    },
  ) {
    await this.pageService.assertCanEdit(p.pageId, p.userId, p.orgId);
    return this.blockService.createBlock(p.pageId, p.data);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.BLOCK_UPDATE)
  async updateBlock(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      blockId: string;
      patch: Parameters<BlockService['updateBlock']>[2];
    },
  ) {
    await this.pageService.assertCanEdit(p.pageId, p.userId, p.orgId);
    return this.blockService.updateBlock(p.pageId, p.blockId, p.patch);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.BLOCK_DELETE)
  async deleteBlock(
    @Payload()
    p: { userId: string; orgId: string; pageId: string; blockId: string },
  ) {
    await this.pageService.assertCanEdit(p.pageId, p.userId, p.orgId);
    return this.blockService.deleteBlock(p.pageId, p.blockId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.SHARE_CREATE)
  createShare(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      expiresAt?: string | null;
    },
  ) {
    return this.shareLinkService.createOrRotate(
      p.pageId,
      p.userId,
      p.orgId,
      p.expiresAt,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.SHARE_UPDATE)
  updateShare(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      patch: { isEnabled?: boolean; expiresAt?: string | null };
    },
  ) {
    return this.shareLinkService.update(p.pageId, p.userId, p.orgId, p.patch);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.SHARE_REVOKE)
  revokeShare(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.shareLinkService.revoke(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.SHARE_GET)
  getShare(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.shareLinkService.getByPage(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.PAGE_PUBLIC_GET)
  getPublicPage(@Payload() p: { shareToken: string }) {
    return this.shareLinkService.getPublicByToken(p.shareToken);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COLLABORATOR_LIST)
  listCollaborators(
    @Payload() p: { userId: string; orgId: string; pageId: string },
  ) {
    return this.collaboratorService.list(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COLLABORATOR_INVITE)
  inviteCollaborator(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      email: string;
      permission: string;
    },
  ) {
    return this.collaboratorService.invite(
      p.pageId,
      p.userId,
      p.orgId,
      p.email,
      p.permission,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COLLABORATOR_UPDATE)
  updateCollaborator(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      collaboratorUserId: string;
      permission: string;
    },
  ) {
    return this.collaboratorService.updatePermission(
      p.pageId,
      p.userId,
      p.orgId,
      p.collaboratorUserId,
      p.permission,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COLLABORATOR_REMOVE)
  removeCollaborator(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      collaboratorUserId: string;
    },
  ) {
    return this.collaboratorService.remove(
      p.pageId,
      p.userId,
      p.orgId,
      p.collaboratorUserId,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COMMENT_LIST)
  listComments(@Payload() p: { userId: string; orgId: string; pageId: string }) {
    return this.commentService.list(p.pageId, p.userId, p.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COMMENT_CREATE)
  createComment(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      body: string;
      parentCommentId?: string | null;
    },
  ) {
    return this.commentService.create(
      p.pageId,
      p.userId,
      p.orgId,
      p.body,
      p.parentCommentId,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COMMENT_UPDATE)
  updateComment(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      commentId: string;
      body: string;
    },
  ) {
    return this.commentService.update(
      p.pageId,
      p.commentId,
      p.userId,
      p.orgId,
      p.body,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.COMMENT_DELETE)
  deleteComment(
    @Payload()
    p: {
      userId: string;
      orgId: string;
      pageId: string;
      commentId: string;
    },
  ) {
    return this.commentService.delete(
      p.pageId,
      p.commentId,
      p.userId,
      p.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTION.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const pages = await this.pageRepo.find({ where: { organizationId: orgId } });
    const pageIds = pages.map((p) => p.id);
    const [blocks, shareLinks, collaborators, comments] = await Promise.all([
      pageIds.length ? this.blockRepo.find({ where: { pageId: In(pageIds) } }) : [],
      pageIds.length
        ? this.shareLinkRepo.find({ where: { pageId: In(pageIds) } })
        : [],
      pageIds.length
        ? this.collaboratorRepo.find({ where: { pageId: In(pageIds) } })
        : [],
      pageIds.length
        ? this.commentRepo.find({ where: { pageId: In(pageIds) } })
        : [],
    ]);
    return {
      pages,
      blocks,
      shareLinks,
      collaborators,
      comments,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.NOTION.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const pageIds = (
      await this.pageRepo.find({ where: { organizationId: orgId }, select: ['id'] })
    ).map((p) => p.id);
    if (pageIds.length > 0) {
      await this.commentRepo.delete({ pageId: In(pageIds) });
      await this.collaboratorRepo.delete({ pageId: In(pageIds) });
      await this.shareLinkRepo.delete({ pageId: In(pageIds) });
      await this.blockRepo.delete({ pageId: In(pageIds) });
    }
    const result = await this.pageRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      pagesRemoved: result.affected ?? 0,
    };
  }
}
