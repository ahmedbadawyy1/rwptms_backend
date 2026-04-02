import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Channel, ChannelType } from '../entities/channel.entity';
import { ChannelMember, ChannelMemberRole } from '../entities/channel-member.entity';
import { Message } from '../entities/message.entity';

export interface CreateSystemChannelDto {
  orgId: string;
  name: string;
  type: ChannelType;
  teamId?: string;
  isReadonly?: boolean;
  createdBy: string;
}

export interface CreateChannelDto {
  orgId: string;
  name: string;
  type?: ChannelType;
  description?: string;
  memberIds?: string[];
  createdBy: string;
}

@Injectable()
export class ChannelService {
  private readonly logger = new Logger(ChannelService.name);

  constructor(
    @InjectRepository(Channel)
    private readonly channelRepo: Repository<Channel>,
    @InjectRepository(ChannelMember)
    private readonly memberRepo: Repository<ChannelMember>,
    @InjectRepository(Message)
    private readonly messageRepo: Repository<Message>,
  ) {}

  async createSystemChannel(dto: CreateSystemChannelDto): Promise<Channel> {
    const slug = dto.name.toLowerCase().replace(/\s+/g, '-');
    const existing = await this.channelRepo.findOne({
      where: { organizationId: dto.orgId, slug },
    });
    if (existing) return existing;

    const channel = this.channelRepo.create({
      organizationId: dto.orgId,
      name: dto.name,
      slug,
      type: dto.type,
      teamId: dto.teamId ?? null,
      isReadonly: dto.isReadonly ?? false,
      createdBy: dto.createdBy,
    });
    try {
      return await this.channelRepo.save(channel);
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e as QueryFailedError & { driverError?: { code?: string } }).driverError?.code ===
          '23505'
      ) {
        const again = await this.channelRepo.findOne({
          where: { organizationId: dto.orgId, slug },
        });
        if (again) return again;
      }
      throw e;
    }
  }

  async createChannel(dto: CreateChannelDto): Promise<Channel> {
    const slug = dto.name.toLowerCase().replace(/\s+/g, '-');
    const existing = await this.channelRepo.findOne({
      where: { organizationId: dto.orgId, slug },
    });
    if (existing) {
      throw new RpcException({ code: 'CHANNEL_EXISTS', message: 'Channel with that name already exists' });
    }

    let channel: Channel;
    try {
      channel = await this.channelRepo.save(
        this.channelRepo.create({
          organizationId: dto.orgId,
          name: dto.name,
          slug,
          type: dto.type ?? 'custom',
          description: dto.description ?? null,
          isReadonly: false,
          createdBy: dto.createdBy,
        }),
      );
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e as QueryFailedError & { driverError?: { code?: string } }).driverError?.code ===
          '23505'
      ) {
        throw new RpcException({
          code: 'CHANNEL_EXISTS',
          message: 'Channel with that name already exists',
        });
      }
      throw e;
    }

    await this.addMember(channel.id, dto.createdBy, 'owner');
    if (dto.memberIds?.length) {
      for (const userId of dto.memberIds) {
        if (userId !== dto.createdBy) {
          await this.addMember(channel.id, userId, 'member');
        }
      }
    }

    return channel;
  }

  async listChannels(userId: string, orgId: string): Promise<(Channel & { unreadCount: number })[]> {
    const memberships = await this.memberRepo.find({ where: { userId } });
    const channelIds = memberships.map((m) => m.channelId);

    if (!channelIds.length) return [];

    const channels = await this.channelRepo
      .createQueryBuilder('c')
      .where('c.id IN (:...ids)', { ids: channelIds })
      .andWhere('c.organization_id = :orgId', { orgId })
      .andWhere('c.is_archived = false')
      .orderBy('c.updated_at', 'DESC')
      .getMany();

    const membershipMap = new Map(memberships.map((m) => [m.channelId, m]));

    const result = await Promise.all(
      channels.map(async (channel) => {
        const membership = membershipMap.get(channel.id);
        const lastReadAt = membership?.lastReadAt ?? new Date(0);

        const unreadCount = await this.messageRepo
          .createQueryBuilder('m')
          .where('m.channel_id = :channelId', { channelId: channel.id })
          .andWhere('m.created_at > :lastReadAt', { lastReadAt })
          .andWhere('m.is_deleted = false')
          .getCount();

        return { ...channel, unreadCount };
      }),
    );

    return result;
  }

  async getChannel(id: string, userId: string): Promise<Channel & { members: ChannelMember[] }> {
    const channel = await this.channelRepo.findOne({ where: { id } });
    if (!channel) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Channel not found' });
    }

    const membership = await this.memberRepo.findOne({ where: { channelId: id, userId } });
    if (!membership) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    const members = await this.memberRepo.find({ where: { channelId: id } });
    return { ...channel, members };
  }

  async updateChannel(
    id: string,
    userId: string,
    updates: { name?: string; description?: string },
  ): Promise<Channel> {
    const channel = await this.channelRepo.findOne({ where: { id } });
    if (!channel) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Channel not found' });
    }

    if (updates.name) {
      channel.name = updates.name;
      channel.slug = updates.name.toLowerCase().replace(/\s+/g, '-');
    }
    if (updates.description !== undefined) {
      channel.description = updates.description ?? null;
    }

    return this.channelRepo.save(channel);
  }

  async archiveChannel(id: string): Promise<{ success: boolean }> {
    await this.channelRepo.update(id, { isArchived: true });
    return { success: true };
  }

  async addMember(channelId: string, userId: string, role: ChannelMemberRole = 'member'): Promise<ChannelMember> {
    const existing = await this.memberRepo.findOne({ where: { channelId, userId } });
    if (existing) return existing;

    const member = this.memberRepo.create({
      channelId,
      userId,
      role,
      lastReadAt: new Date(),
    });
    return this.memberRepo.save(member);
  }

  async removeMember(channelId: string, userId: string): Promise<{ success: boolean }> {
    await this.memberRepo.delete({ channelId, userId });
    return { success: true };
  }

  async markRead(channelId: string, userId: string): Promise<{ unread: number }> {
    await this.memberRepo.update({ channelId, userId }, { lastReadAt: new Date() });
    return { unread: 0 };
  }

  async getUserChannelIds(userId: string): Promise<string[]> {
    const memberships = await this.memberRepo.find({ where: { userId } });
    return memberships.map((m) => m.channelId);
  }

  async assertMembership(channelId: string, userId: string): Promise<boolean> {
    const member = await this.memberRepo.findOne({ where: { channelId, userId } });
    return !!member;
  }
}
