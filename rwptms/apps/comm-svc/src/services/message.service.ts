import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { ClientProxy } from '@nestjs/microservices';
import { Message } from '../entities/message.entity';
import { MessageAttachment } from '../entities/message-attachment.entity';
import { ChannelMember } from '../entities/channel-member.entity';

export interface SendMessageDto {
  channelId: string;
  userId: string;
  organizationId: string;
  content?: string;
  parentId?: string;
  mentions?: string[];
  attachments?: Array<{
    fileName: string;
    fileSize?: number;
    fileType?: string;
    storagePath?: string;
    thumbnail?: string;
  }>;
}

@Injectable()
export class MessageService {
  private readonly logger = new Logger(MessageService.name);

  constructor(
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
    @InjectRepository(MessageAttachment)
    private readonly attachmentRepo: Repository<MessageAttachment>,
    @InjectRepository(ChannelMember)
    private readonly memberRepo: Repository<ChannelMember>,
    @Inject('EVENT_CLIENT')
    private readonly eventClient: ClientProxy,
  ) {}

  async sendMessage(
    dto: SendMessageDto,
  ): Promise<Message & { attachments: MessageAttachment[] }> {
    if (!dto.content && (!dto.attachments || dto.attachments.length === 0)) {
      throw new RpcException({ code: 'INVALID_INPUT', message: 'Message must have content or attachments' });
    }

    const member = await this.memberRepo.findOne({
      where: { channelId: dto.channelId, userId: dto.userId },
    });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    if (dto.parentId) {
      const parent = await this.messageRepo.findOne({ where: { id: dto.parentId } });
      if (!parent || parent.channelId !== dto.channelId || parent.isDeleted) {
        throw new RpcException({ code: 'INVALID_INPUT', message: 'Invalid parent message' });
      }
      if (parent.parentId) {
        throw new RpcException({ code: 'INVALID_INPUT', message: 'Can only reply to a top-level message' });
      }
    }

    const message = await this.messageRepo.save(
      this.messageRepo.create({
        channelId: dto.channelId,
        userId: dto.userId,
        organizationId: dto.organizationId,
        content: dto.content ?? null,
        contentType: dto.attachments?.length ? 'file' : 'text',
        parentId: dto.parentId ?? null,
        mentions: dto.mentions ?? null,
        reactions: {},
      }),
    );

    if (dto.attachments?.length) {
      for (const att of dto.attachments) {
        await this.attachmentRepo.save(
          this.attachmentRepo.create({ messageId: message.id, ...att }),
        );
      }
    }

    const attachments = await this.attachmentRepo.find({
      where: { messageId: message.id },
      order: { createdAt: 'ASC' },
    });
    const messagePayload = { ...message, attachments };

    this.eventClient.emit('comm.message.sent', {
      message: messagePayload,
      channelId: dto.channelId,
      organizationId: dto.organizationId,
    });

    if (dto.mentions?.length) {
      for (const mentionedUserId of dto.mentions) {
        this.eventClient.emit('comm.mention.created', {
          message: messagePayload,
          channelId: dto.channelId,
          toUserId: mentionedUserId,
          fromUserId: dto.userId,
        });
      }
    }

    return messagePayload;
  }

  async listMessages(
    channelId: string,
    userId: string,
    cursor?: string,
    limit = 50,
  ): Promise<{
    messages: Array<Message & { attachments: MessageAttachment[] }>;
    nextCursor: string | null;
  }> {
    const member = await this.memberRepo.findOne({ where: { channelId, userId } });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    const qb = this.messageRepo
      .createQueryBuilder('m')
      .where('m.channel_id = :channelId', { channelId })
      .andWhere('m.parent_id IS NULL')
      .andWhere('m.is_deleted = false')
      .orderBy('m.created_at', 'DESC')
      .take(limit + 1);

    if (cursor) {
      qb.andWhere('m.created_at < :cursor', { cursor: new Date(cursor) });
    }

    const rows = await qb.getMany();
    const hasMore = rows.length > limit;
    const messages = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? messages[messages.length - 1].createdAt.toISOString() : null;

    return {
      messages: await this.attachAttachments(messages.reverse()),
      nextCursor,
    };
  }

  async getThreadReplies(
    parentId: string,
    userId: string,
  ): Promise<Array<Message & { attachments: MessageAttachment[] }>> {
    const parent = await this.messageRepo.findOne({ where: { id: parentId } });
    if (!parent) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Message not found' });
    }

    const member = await this.memberRepo.findOne({ where: { channelId: parent.channelId, userId } });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    const replies = await this.messageRepo.find({
      where: { parentId, isDeleted: false },
      order: { createdAt: 'ASC' },
    });
    return this.attachAttachments(replies);
  }

  private async attachAttachments(
    messages: Message[],
  ): Promise<Array<Message & { attachments: MessageAttachment[] }>> {
    if (!messages.length) return [];
    const ids = messages.map((m) => m.id);
    const all = await this.attachmentRepo.find({
      where: { messageId: In(ids) },
      order: { createdAt: 'ASC' },
    });
    const by = new Map<string, MessageAttachment[]>();
    for (const a of all) {
      const list = by.get(a.messageId) ?? [];
      list.push(a);
      by.set(a.messageId, list);
    }
    return messages.map((m) => ({ ...m, attachments: by.get(m.id) ?? [] }));
  }

  async editMessage(id: string, userId: string, content: string): Promise<Message> {
    const message = await this.messageRepo.findOne({ where: { id } });
    if (!message) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Message not found' });
    }
    if (message.userId !== userId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Can only edit your own messages' });
    }

    message.content = content;
    message.isEdited = true;
    message.editedAt = new Date();
    const updated = await this.messageRepo.save(message);

    this.eventClient.emit('comm.message.edited', {
      messageId: id,
      content,
      editedAt: updated.editedAt,
      channelId: message.channelId,
    });

    return updated;
  }

  async deleteMessage(id: string, userId: string, authRole: string): Promise<{ success: boolean }> {
    const message = await this.messageRepo.findOne({ where: { id } });
    if (!message) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Message not found' });
    }

    const isOwner = message.userId === userId;
    const isManager = ['manager', 'org_admin', 'super_admin'].includes(authRole);

    if (!isOwner && !isManager) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Cannot delete this message' });
    }

    await this.messageRepo.update(id, { isDeleted: true });

    this.eventClient.emit('comm.message.deleted', {
      messageId: id,
      channelId: message.channelId,
    });

    return { success: true };
  }

  async addReaction(messageId: string, userId: string, emoji: string): Promise<{ reactions: Record<string, string[]> }> {
    const message = await this.messageRepo.findOne({ where: { id: messageId } });
    if (!message) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Message not found' });
    }

    const member = await this.memberRepo.findOne({
      where: { channelId: message.channelId, userId },
    });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    const reactions = { ...(message.reactions ?? {}) };
    const users = reactions[emoji] ?? [];

    if (users.includes(userId)) {
      reactions[emoji] = users.filter((uid) => uid !== userId);
      if (!reactions[emoji].length) delete reactions[emoji];
    } else {
      reactions[emoji] = [...users, userId];
    }

    await this.messageRepo.update(messageId, { reactions });

    this.eventClient.emit('comm.message.reaction', {
      messageId,
      reactions,
      channelId: message.channelId,
    });

    return { reactions };
  }

  async pinMessage(messageId: string, channelId: string): Promise<{ pinned: boolean }> {
    await this.messageRepo.update(messageId, { isPinned: true });
    return { pinned: true };
  }

  async getPinnedMessages(channelId: string, userId: string): Promise<Message[]> {
    const member = await this.memberRepo.findOne({ where: { channelId, userId } });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    return this.messageRepo.find({
      where: { channelId, isPinned: true, isDeleted: false },
      order: { createdAt: 'DESC' },
    });
  }

  async searchMessages(
    orgId: string,
    userId: string,
    query: string,
    channelId?: string,
  ): Promise<Message[]> {
    const qb = this.messageRepo
      .createQueryBuilder('m')
      .where('m.organization_id = :orgId', { orgId })
      .andWhere('m.is_deleted = false')
      .andWhere(`to_tsvector('english', COALESCE(m.content, '')) @@ plainto_tsquery('english', :query)`, { query })
      .orderBy('m.created_at', 'DESC')
      .take(50);

    if (channelId) {
      qb.andWhere('m.channel_id = :channelId', { channelId });
    } else {
      const memberQb = this.memberRepo
        .createQueryBuilder('cm')
        .select('cm.channel_id')
        .where('cm.user_id = :userId', { userId });
      qb.andWhere(`m.channel_id IN (${memberQb.getQuery()})`, { userId });
    }

    return qb.getMany();
  }

  async getAttachments(messageId: string): Promise<MessageAttachment[]> {
    return this.attachmentRepo.find({ where: { messageId } });
  }

  async getAttachmentForDownload(
    attachmentId: string,
    messageId: string,
    userId: string,
  ): Promise<MessageAttachment> {
    const att = await this.attachmentRepo.findOne({
      where: { id: attachmentId, messageId },
    });
    if (!att?.storagePath) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Attachment not found' });
    }
    const message = await this.messageRepo.findOne({ where: { id: messageId } });
    if (!message) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Message not found' });
    }
    const member = await this.memberRepo.findOne({
      where: { channelId: message.channelId, userId },
    });
    if (!member) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }
    return att;
  }
}
