import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { ClientProxy } from '@nestjs/microservices';
import { Channel, ChannelType } from '../entities/channel.entity';

function channelTypeSortOrder(type: ChannelType): number {
  if (type === 'direct') return 0;
  if (type === 'general') return 1;
  if (type === 'team') return 2;
  return 3;
}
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

/** Convert a display name to a URL-safe slug: lowercase, spaces→hyphens, remove special chars. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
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
    @Inject('EVENT_CLIENT')
    private readonly eventClient: ClientProxy,
  ) {}

  /** Generate a slug that is unique within the org by appending -2, -3 etc. if needed. */
  private async findUniqueSlug(orgId: string, baseSlug: string): Promise<string> {
    let slug = baseSlug;
    let attempt = 2;
    while (true) {
      const exists = await this.channelRepo.findOne({ where: { organizationId: orgId, slug } });
      if (!exists) return slug;
      slug = `${baseSlug}-${attempt++}`;
    }
  }

  async createSystemChannel(dto: CreateSystemChannelDto): Promise<Channel> {
    const baseSlug = slugify(dto.name);
    const existing = await this.channelRepo.findOne({
      where: { organizationId: dto.orgId, slug: baseSlug },
    });
    if (existing) return existing;

    const channel = this.channelRepo.create({
      organizationId: dto.orgId,
      name: dto.name,
      slug: baseSlug,
      type: dto.type,
      teamId: dto.teamId ?? null,
      isReadonly: dto.isReadonly ?? false,
      createdBy: dto.createdBy,
    });
    try {
      const saved = await this.channelRepo.save(channel);
      this.eventClient.emit('comm.channel.created', {
        channel: saved,
        orgId: dto.orgId,
      });
      return saved;
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e as QueryFailedError & { driverError?: { code?: string } }).driverError?.code === '23505'
      ) {
        const again = await this.channelRepo.findOne({
          where: { organizationId: dto.orgId, slug: baseSlug },
        });
        if (again) return again;
      }
      throw e;
    }
  }

  async createChannel(dto: CreateChannelDto): Promise<Channel> {
    const baseSlug = slugify(dto.name);
    const existingCheck = await this.channelRepo.findOne({
      where: { organizationId: dto.orgId, slug: baseSlug },
    });
    if (existingCheck) {
      throw new RpcException({ code: 'CHANNEL_EXISTS', message: 'Channel with that name already exists' });
    }

    let channel: Channel;
    try {
      channel = await this.channelRepo.save(
        this.channelRepo.create({
          organizationId: dto.orgId,
          name: dto.name,
          slug: baseSlug,
          type: dto.type ?? 'custom',
          description: dto.description ?? null,
          isReadonly: false,
          createdBy: dto.createdBy,
        }),
      );
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e as QueryFailedError & { driverError?: { code?: string } }).driverError?.code === '23505'
      ) {
        throw new RpcException({ code: 'CHANNEL_EXISTS', message: 'Channel with that name already exists' });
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

    this.eventClient.emit('comm.channel.created', {
      channel,
      orgId: dto.orgId,
    });

    return channel;
  }

  async listChannels(
    userId: string,
    orgId: string,
  ): Promise<(Channel & { unreadCount: number; peerUserId?: string | null })[]> {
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

    const directIds = channels.filter((c) => c.type === 'direct').map((c) => c.id);
    const peerByChannelId = new Map<string, string>();
    if (directIds.length) {
      const peerRows = await this.memberRepo
        .createQueryBuilder('m')
        .select('m.channel_id', 'channelId')
        .addSelect('m.user_id', 'userId')
        .where('m.channel_id IN (:...ids)', { ids: directIds })
        .andWhere('m.user_id != :uid', { uid: userId })
        .getRawMany<{ channelId: string; userId: string }>();
      for (const row of peerRows) {
        peerByChannelId.set(row.channelId, row.userId);
      }
    }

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

        const peerUserId =
          channel.type === 'direct' ? peerByChannelId.get(channel.id) ?? null : null;

        return { ...channel, unreadCount, peerUserId };
      }),
    );

    result.sort((a, b) => {
      if (b.unreadCount !== a.unreadCount) return b.unreadCount - a.unreadCount;
      const td = channelTypeSortOrder(a.type) - channelTypeSortOrder(b.type);
      if (td !== 0) return td;
      return a.name.localeCompare(b.name);
    });

    return result;
  }

  async getChannel(
    id: string,
    userId: string,
    orgId: string,
  ): Promise<Channel & { members: ChannelMember[]; peerUserId?: string | null }> {
    if (!orgId?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'organizationId is required',
      });
    }
    const channel = await this.channelRepo.findOne({
      where: { id, organizationId: orgId },
    });
    if (!channel) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Channel not found' });
    }

    const membership = await this.memberRepo.findOne({ where: { channelId: id, userId } });
    if (!membership) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }

    const members = await this.memberRepo.find({ where: { channelId: id } });
    const peerUserId =
      channel.type === 'direct'
        ? members.find((m) => m.userId !== userId)?.userId ?? null
        : null;
    return { ...channel, members, peerUserId };
  }

  /** Find the team channel by teamId. Returns null if not found. */
  async getChannelByTeamId(teamId: string): Promise<Channel | null> {
    return this.channelRepo.findOne({ where: { teamId, isArchived: false } });
  }

  /** Find the #general channel for an org. */
  async findGeneralChannel(orgId: string): Promise<Channel | null> {
    return this.channelRepo.findOne({
      where: { organizationId: orgId, type: 'general', isReadonly: false, isArchived: false },
    });
  }

  /** Find #announcements (readonly org-wide channel). */
  async findAnnouncementsChannel(orgId: string): Promise<Channel | null> {
    return this.channelRepo.findOne({
      where: { organizationId: orgId, slug: 'announcements', isArchived: false },
    });
  }

  /**
   * Create DM channels for every pair in `userIds` (n choose 2). Used when an org is created
   * or when bulk-syncing. Suppresses per-channel NATS noise by default — clients reload channel list.
   */
  async ensureAllPairwiseDMs(orgId: string, userIds: string[]): Promise<void> {
    const ids = [...new Set(userIds)].filter(Boolean);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        await this.getOrCreateDM(ids[i], ids[j], orgId, { emitEvents: false });
      }
    }
  }

  /**
   * Get or create a DM channel between two users. Channel slug is deterministic
   * (sorted user ids). Voice / screen share use the same channel as chat.
   */
  async getOrCreateDM(
    userId1: string,
    userId2: string,
    orgId: string,
    options?: { emitEvents?: boolean },
  ): Promise<Channel> {
    const emitEvents = options?.emitEvents !== false;
    const sortedIds = [userId1, userId2].sort();
    const slug = `dm-${sortedIds.join('-')}`.substring(0, 80);

    const existing = await this.channelRepo.findOne({ where: { organizationId: orgId, slug } });
    if (existing) return existing;

    const channel = await this.channelRepo.save(
      this.channelRepo.create({
        organizationId: orgId,
        name: slug,
        slug,
        type: 'direct',
        isReadonly: false,
        createdBy: userId1,
      }),
    );

    await this.addMember(channel.id, userId1, 'member', { emitEvent: emitEvents });
    await this.addMember(channel.id, userId2, 'member', { emitEvent: emitEvents });

    if (emitEvents) {
      this.eventClient.emit('comm.channel.created', {
        channel,
        orgId,
      });
    }

    return channel;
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
      const newSlug = await this.findUniqueSlug(channel.organizationId, slugify(updates.name));
      channel.name = updates.name;
      channel.slug = newSlug;
    }
    if (updates.description !== undefined) {
      channel.description = updates.description ?? null;
    }

    const saved = await this.channelRepo.save(channel);

    this.eventClient.emit('comm.channel.updated', {
      channelId: id,
      channel: saved,
      orgId: saved.organizationId,
    });

    return saved;
  }

  /** Update team channel name + slug when the team is renamed. Emits channel:updated. */
  async renameTeamChannel(teamId: string, newName: string): Promise<Channel | null> {
    const channel = await this.channelRepo.findOne({ where: { teamId, isArchived: false } });
    if (!channel) return null;

    const oldName = channel.name;
    const newSlug = await this.findUniqueSlug(channel.organizationId, `team-${slugify(newName)}`);
    await this.channelRepo.update(channel.id, { name: newSlug, slug: newSlug });

    const updated = await this.channelRepo.findOne({ where: { id: channel.id } });
    if (!updated) return null;

    this.eventClient.emit('comm.channel.updated', {
      channelId: channel.id,
      channel: updated,
      orgId: channel.organizationId,
      oldName,
    });

    return updated;
  }

  async archiveChannel(id: string): Promise<{ success: boolean }> {
    const channel = await this.channelRepo.findOne({ where: { id } });
    if (!channel) return { success: false };

    if (channel.slug === 'general' || channel.slug === 'announcements') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot archive the organization #general or #announcements channel',
      });
    }

    await this.channelRepo.update(id, { isArchived: true, endedAt: new Date() });
    await this.memberRepo.delete({ channelId: id });

    this.eventClient.emit('comm.channel.archived', {
      channelId: id,
      orgId: channel.organizationId,
    });

    return { success: true };
  }

  async addMember(
    channelId: string,
    userId: string,
    role: ChannelMemberRole = 'member',
    options?: { emitEvent?: boolean },
  ): Promise<ChannelMember> {
    const existing = await this.memberRepo.findOne({ where: { channelId, userId } });
    if (existing) return existing;

    try {
      const member = this.memberRepo.create({
        channelId,
        userId,
        role,
        lastReadAt: new Date(),
      });
      const saved = await this.memberRepo.save(member);

      const emitEvent = options?.emitEvent !== false;
      const channel = await this.channelRepo.findOne({ where: { id: channelId } });
      if (channel && emitEvent) {
        this.eventClient.emit('comm.member.added', {
          channelId,
          userId,
          role,
          orgId: channel.organizationId,
        });
      }

      return saved;
    } catch (e) {
      if (
        e instanceof QueryFailedError &&
        (e as QueryFailedError & { driverError?: { code?: string } }).driverError?.code === '23505'
      ) {
        const again = await this.memberRepo.findOne({ where: { channelId, userId } });
        if (again) return again;
      }
      throw e;
    }
  }

  async removeMember(
    channelId: string,
    userId: string,
    options?: { forceRemoveFromGeneral?: boolean },
  ): Promise<{ success: boolean }> {
    const ch = await this.channelRepo.findOne({ where: { id: channelId } });
    if (ch?.slug === 'general' && !options?.forceRemoveFromGeneral) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Cannot remove active members from #general (deactivation still removes the user)',
      });
    }

    await this.memberRepo.delete({ channelId, userId });

    const channel = await this.channelRepo.findOne({ where: { id: channelId } });
    if (channel) {
      this.eventClient.emit('comm.member.removed', {
        channelId,
        userId,
        orgId: channel.organizationId,
      });
    }

    return { success: true };
  }

  async markRead(channelId: string, userId: string): Promise<{ unread: number }> {
    await this.memberRepo.update({ channelId, userId }, { lastReadAt: new Date() });
    return { unread: 0 };
  }

  async muteChannel(channelId: string, userId: string, isMuted: boolean): Promise<{ muted: boolean }> {
    await this.memberRepo.update({ channelId, userId }, { isMuted });
    return { muted: isMuted };
  }

  /** Flip mute flag for the current user (spec: mute_toggle). */
  async muteToggle(channelId: string, userId: string): Promise<{ muted: boolean }> {
    const row = await this.memberRepo.findOne({ where: { channelId, userId } });
    if (!row) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Not a member of this channel' });
    }
    const next = !row.isMuted;
    await this.memberRepo.update({ channelId, userId }, { isMuted: next });
    return { muted: next };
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
