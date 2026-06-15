import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, IsNull } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { RpcException } from '@nestjs/microservices';
import { PageComment } from '../entities';
import { PermissionService } from './permission.service';

export interface CommentNode {
  id: string;
  authorId: string;
  body: string;
  parentCommentId: string | null;
  createdAt: Date;
  updatedAt: Date;
  replies: CommentNode[];
}

@Injectable()
export class CommentService {
  constructor(
    @InjectRepository(PageComment)
    private readonly commentRepo: Repository<PageComment>,
    private readonly permissionService: PermissionService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  private buildThread(comments: PageComment[]): CommentNode[] {
    const nodes = new Map<string, CommentNode>();
    for (const c of comments) {
      nodes.set(c.id, {
        id: c.id,
        authorId: c.authorId,
        body: c.body,
        parentCommentId: c.parentCommentId,
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        replies: [],
      });
    }
    const roots: CommentNode[] = [];
    for (const node of nodes.values()) {
      if (node.parentCommentId && nodes.has(node.parentCommentId)) {
        nodes.get(node.parentCommentId)!.replies.push(node);
      } else {
        roots.push(node);
      }
    }
    return roots;
  }

  async list(pageId: string, userId: string, orgId: string) {
    await this.permissionService.assertPageAccess(pageId, userId, orgId, 'view');
    const comments = await this.commentRepo.find({
      where: { pageId, deletedAt: IsNull() },
      order: { createdAt: 'ASC' },
    });
    return this.buildThread(comments);
  }

  async create(
    pageId: string,
    userId: string,
    orgId: string,
    body: string,
    parentCommentId?: string | null,
  ) {
    await this.permissionService.assertPageAccess(
      pageId,
      userId,
      orgId,
      'comment',
    );
    if (!body?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Comment body is required',
      });
    }
    if (parentCommentId) {
      const parent = await this.commentRepo.findOne({
        where: { id: parentCommentId, pageId, deletedAt: IsNull() },
      });
      if (!parent) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'Parent comment not found',
        });
      }
    }
    const comment = this.commentRepo.create({
      pageId,
      authorId: userId,
      body: body.trim(),
      parentCommentId: parentCommentId ?? null,
    });
    const saved = await this.commentRepo.save(comment);

    this.eventClient.emit('notion.comment_added', {
      pageId,
      commentId: saved.id,
      authorId: userId,
      orgId,
      body: saved.body,
    });

    return {
      id: saved.id,
      authorId: saved.authorId,
      body: saved.body,
      parentCommentId: saved.parentCommentId,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };
  }

  async update(
    pageId: string,
    commentId: string,
    userId: string,
    orgId: string,
    body: string,
  ) {
    await this.permissionService.assertPageAccess(
      pageId,
      userId,
      orgId,
      'comment',
    );
    const comment = await this.commentRepo.findOne({
      where: { id: commentId, pageId, deletedAt: IsNull() },
    });
    if (!comment) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Comment not found',
      });
    }
    const role = await this.permissionService.resolveRole(pageId, userId, orgId);
    if (comment.authorId !== userId && role !== 'owner') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot edit this comment',
      });
    }
    comment.body = body.trim();
    const saved = await this.commentRepo.save(comment);
    return {
      id: saved.id,
      body: saved.body,
      updatedAt: saved.updatedAt,
    };
  }

  async delete(
    pageId: string,
    commentId: string,
    userId: string,
    orgId: string,
  ) {
    await this.permissionService.assertPageAccess(
      pageId,
      userId,
      orgId,
      'comment',
    );
    const comment = await this.commentRepo.findOne({
      where: { id: commentId, pageId, deletedAt: IsNull() },
    });
    if (!comment) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Comment not found',
      });
    }
    const role = await this.permissionService.resolveRole(pageId, userId, orgId);
    if (comment.authorId !== userId && role !== 'owner') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot delete this comment',
      });
    }
    comment.deletedAt = new Date();
    await this.commentRepo.save(comment);
    return { deleted: true };
  }
}
