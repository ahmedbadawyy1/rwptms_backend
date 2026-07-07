import { Controller, Headers, Logger, Post, Req } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import * as express from 'express';
import { Channel, ChannelMember, Message, MessageAttachment, VoiceRoom, VoiceParticipant } from './entities';
import { ChannelService } from './services/channel.service';
import { MessageService } from './services/message.service';
import { VoiceService } from './services/voice.service';

/** Reserved UUID that represents the system actor for auto-generated channel messages. */
const SYSTEM_UUID = '00000000-0000-0000-0000-000000000000';

@Controller()
export class CommSvcController {
  private readonly logger = new Logger(CommSvcController.name);

  constructor(
    private readonly channelService: ChannelService,
    private readonly messageService: MessageService,
    private readonly voiceService: VoiceService,
    @InjectRepository(Channel) private readonly channelRepo: Repository<Channel>,
    @InjectRepository(ChannelMember) private readonly channelMemberRepo: Repository<ChannelMember>,
    @InjectRepository(Message) private readonly messageRepo: Repository<Message>,
    @InjectRepository(MessageAttachment) private readonly attachmentRepo: Repository<MessageAttachment>,
    @InjectRepository(VoiceRoom) private readonly voiceRoomRepo: Repository<VoiceRoom>,
    @InjectRepository(VoiceParticipant) private readonly voiceParticipantRepo: Repository<VoiceParticipant>,
  ) {}

  // ─── NATS auto-channel event listeners ──────────────────────────────────────

  /**
   * org.registered → Create #general + #announcements for the new org.
   * Add all existing org members to #general. Add admin as owner of #announcements.
   */
  @EventPattern('org.registered')
  async onOrgRegistered(
    @Payload()
    event: {
      orgId: string;
      adminUserId: string;
      /** IDs of ALL current org members (usually just the admin at creation time). */
      memberIds?: string[];
    },
  ): Promise<void> {
    if (!event?.orgId || !event?.adminUserId) return;
    try {
      const general = await this.channelService.createSystemChannel({
        orgId: event.orgId,
        name: 'general',
        type: 'general',
        createdBy: SYSTEM_UUID,
      });

      const announcements = await this.channelService.createSystemChannel({
        orgId: event.orgId,
        name: 'announcements',
        type: 'general',
        isReadonly: true,
        createdBy: SYSTEM_UUID,
      });

      for (const uid of event.memberIds ?? [event.adminUserId]) {
        await this.channelService.addMember(general.id, uid, 'member');
      }

      await this.channelService.addMember(announcements.id, event.adminUserId, 'owner');
      for (const uid of event.memberIds ?? []) {
        if (uid !== event.adminUserId) {
          await this.channelService.addMember(announcements.id, uid, 'member');
        }
      }

      const members = event.memberIds ?? [event.adminUserId];
      await this.channelService.ensureAllPairwiseDMs(event.orgId, members);
    } catch (err) {
      this.logger.error('onOrgRegistered failed', err as Error);
    }
  }

  /**
   * team.created → Create #team-{slug}, add team members + managers, post system welcome message.
   */
  @EventPattern('team.created')
  async onTeamCreated(
    @Payload()
    event: {
      teamId: string;
      teamName: string;
      orgId: string;
      memberIds?: string[];
      managerIds?: string[];
      createdBy?: string;
    },
  ): Promise<void> {
    if (!event?.teamId || !event?.orgId) return;
    try {
      const slug = `team-${slugify(event.teamName)}`;

      const channel = await this.channelService.createSystemChannel({
        orgId: event.orgId,
        name: slug,
        type: 'team',
        teamId: event.teamId,
        createdBy: event.createdBy ?? SYSTEM_UUID,
      });

      for (const uid of event.memberIds ?? []) {
        await this.channelService.addMember(channel.id, uid, 'member');
      }

      for (const managerId of event.managerIds ?? []) {
        if (!event.memberIds?.includes(managerId)) {
          await this.channelService.addMember(channel.id, managerId, 'manager');
        }
      }

      if (event.createdBy && !event.memberIds?.includes(event.createdBy)) {
        await this.channelService.addMember(channel.id, event.createdBy, 'manager');
      }

      await this.messageService.sendSystem(
        channel.id,
        `Welcome to #${slug}! This channel was created automatically for your team.`,
        event.orgId,
      );
    } catch (err) {
      this.logger.error('onTeamCreated failed', err as Error);
    }
  }

  /**
   * team.member_added → Add the employee to their team's channel. Post system notice.
   */
  @EventPattern('team.member_added')
  async onTeamMemberAdded(
    @Payload() event: { teamId: string; userId: string; orgId: string; userName?: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.userId) return;
    try {
      const channel = await this.channelService.getChannelByTeamId(event.teamId);
      if (!channel) return;

      await this.channelService.addMember(channel.id, event.userId, 'member');

      const displayName = event.userName ?? `User ${event.userId.slice(0, 8)}`;
      await this.messageService.sendSystem(
        channel.id,
        `@${displayName} joined the team.`,
        channel.organizationId,
      );
    } catch (err) {
      this.logger.error('onTeamMemberAdded failed', err as Error);
    }
  }

  /**
   * team.member_removed → Remove the employee from the team's channel. Post system notice.
   * Message history is preserved — only membership is revoked.
   */
  @EventPattern('team.member_removed')
  async onTeamMemberRemoved(
    @Payload() event: { teamId: string; userId: string; orgId: string; userName?: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.userId) return;
    try {
      const channel = await this.channelService.getChannelByTeamId(event.teamId);
      if (!channel) return;

      const displayName = event.userName ?? `User ${event.userId.slice(0, 8)}`;
      await this.messageService.sendSystem(
        channel.id,
        `@${displayName} left the team.`,
        channel.organizationId,
      );

      await this.channelService.removeMember(channel.id, event.userId);
    } catch (err) {
      this.logger.error('onTeamMemberRemoved failed', err as Error);
    }
  }

  /**
   * team.renamed → Update the team's channel name + slug. Post system notice.
   * Clients receive channel:updated via ws-gateway and update their sidebar instantly.
   */
  @EventPattern('team.renamed')
  async onTeamRenamed(
    @Payload() event: { teamId: string; oldName: string; newName: string; orgId: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.newName) return;
    try {
      const updated = await this.channelService.renameTeamChannel(event.teamId, event.newName);
      if (!updated) return;

      const oldSlug = `team-${slugify(event.oldName)}`;
      await this.messageService.sendSystem(
        updated.id,
        `Channel renamed from #${oldSlug} to #${updated.slug}.`,
        updated.organizationId,
      );
    } catch (err) {
      this.logger.error('onTeamRenamed failed', err as Error);
    }
  }

  /**
   * team.deleted → Archive the team's channel. Remove all members.
   * History is preserved in archived state. Clients receive channel:archived via ws-gateway.
   */
  @EventPattern('team.deleted')
  async onTeamDeleted(
    @Payload() event: { teamId: string; orgId: string },
  ): Promise<void> {
    if (!event?.teamId) return;
    try {
      const channel = await this.channelService.getChannelByTeamId(event.teamId);
      if (!channel) return;

      await this.channelService.archiveChannel(channel.id);
    } catch (err) {
      this.logger.error('onTeamDeleted failed', err as Error);
    }
  }

  /**
   * user.registered (from user-svc, with orgId) → Add employee to #general + #announcements,
   * provision a DM with every existing active member, welcome message in #general.
   * Auth emits user.registered without orgId — that event is ignored here.
   */
  @EventPattern('user.registered')
  async onUserRegistered(
    @Payload()
    event: {
      userId: string;
      orgId: string;
      userName?: string;
      /** Other active users in the org — a DM channel is created for each pair. */
      peerUserIds?: string[];
    },
  ): Promise<void> {
    if (!event?.userId || !event?.orgId) return;
    try {
      const general = await this.channelService.findGeneralChannel(event.orgId);
      if (!general) return;

      await this.channelService.addMember(general.id, event.userId, 'member');

      const announcements = await this.channelService.findAnnouncementsChannel(event.orgId);
      if (announcements) {
        await this.channelService.addMember(announcements.id, event.userId, 'member');
      }

      for (const peerId of event.peerUserIds ?? []) {
        await this.channelService.getOrCreateDM(event.userId, peerId, event.orgId);
      }

      const displayName = event.userName ?? `User ${event.userId.slice(0, 8)}`;
      await this.messageService.sendSystem(
        general.id,
        `Welcome @${displayName} to the team!`,
        event.orgId,
      );
    } catch (err) {
      this.logger.error('onUserRegistered failed', err as Error);
    }
  }

  /**
   * user.deactivated → Remove the employee from ALL org channels. History is preserved.
   * ws-gateway emits member:removed to each channel via comm.member.removed NATS events.
   */
  @EventPattern('user.deactivated')
  async onUserDeactivated(
    @Payload() event: { userId: string; orgId: string },
  ): Promise<void> {
    if (!event?.userId) return;
    try {
      const channelIds = await this.channelService.getUserChannelIds(event.userId);
      for (const channelId of channelIds) {
        await this.channelService.removeMember(channelId, event.userId, {
          forceRemoveFromGeneral: true,
        });
      }
    } catch (err) {
      this.logger.error('onUserDeactivated failed', err as Error);
    }
  }

  // ─── Livekit webhook ─────────────────────────────────────────────────────────

  @Post('livekit/webhook')
  async handleLivekitWebhook(
    @Req() req: express.Request & { rawBody?: Buffer },
    @Headers('authorization') authorization: string | undefined,
  ): Promise<{ ok: boolean }> {
    const raw =
      req.rawBody && req.rawBody.length > 0
        ? req.rawBody.toString('utf8')
        : typeof req.body === 'object' && req.body !== null
          ? JSON.stringify(req.body)
          : String(req.body ?? '');
    await this.voiceService.handleWebhook(raw, authorization, req.body as Record<string, unknown>);
    return { ok: true };
  }

  // ─── Channel MessagePatterns ──────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_LIST)
  async channelList(@Payload() payload: { userId: string; orgId: string }) {
    return this.channelService.listChannels(payload.userId, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_CREATE)
  async channelCreate(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      name: string;
      description?: string;
      type?: string;
      memberIds?: string[];
    },
  ) {
    return this.channelService.createChannel({
      orgId: payload.orgId,
      name: payload.name,
      description: payload.description,
      type: (payload.type as 'custom') ?? 'custom',
      memberIds: payload.memberIds,
      createdBy: payload.userId,
    });
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_GET)
  async channelGet(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    return this.channelService.getChannel(payload.id, payload.userId, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_UPDATE)
  async channelUpdate(
    @Payload()
    payload: { userId: string; id: string; name?: string; description?: string },
  ) {
    return this.channelService.updateChannel(payload.id, payload.userId, {
      name: payload.name,
      description: payload.description,
    });
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_ARCHIVE)
  async channelArchive(@Payload() payload: { userId: string; id: string }) {
    return this.channelService.archiveChannel(payload.id);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_ADD_MEMBER)
  async channelAddMember(@Payload() payload: { userId: string; channelId: string; targetUserId: string }) {
    return this.channelService.addMember(payload.channelId, payload.targetUserId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_REMOVE_MEMBER)
  async channelRemoveMember(
    @Payload() payload: { userId: string; channelId: string; targetUserId: string },
  ) {
    return this.channelService.removeMember(payload.channelId, payload.targetUserId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_MARK_READ)
  async channelMarkRead(@Payload() payload: { userId: string; channelId: string }) {
    return this.channelService.markRead(payload.channelId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_MUTE)
  async channelMute(
    @Payload() payload: { userId: string; channelId: string; isMuted: boolean },
  ) {
    return this.channelService.muteChannel(payload.channelId, payload.userId, payload.isMuted);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_MUTE_TOGGLE)
  async channelMuteToggle(@Payload() payload: { userId: string; channelId: string }) {
    return this.channelService.muteToggle(payload.channelId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.CHANNEL_GET_DM)
  async channelGetDm(
    @Payload() payload: { userId: string; orgId: string; targetUserId: string },
  ) {
    const channel = await this.channelService.getOrCreateDM(
      payload.userId,
      payload.targetUserId,
      payload.orgId,
    );
    return { ...channel, peerUserId: payload.targetUserId };
  }

  // ─── Message MessagePatterns ───────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_SEND)
  async messageSend(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      channelId: string;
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
    },
  ) {
    return this.messageService.sendMessage({
      channelId: payload.channelId,
      userId: payload.userId,
      organizationId: payload.orgId,
      content: payload.content,
      parentId: payload.parentId,
      mentions: payload.mentions,
      attachments: payload.attachments,
    });
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_LIST)
  async messageList(
    @Payload()
    payload: { userId: string; channelId: string; cursor?: string; limit?: number },
  ) {
    return this.messageService.listMessages(
      payload.channelId,
      payload.userId,
      payload.cursor,
      payload.limit,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_THREAD_REPLIES)
  async messageThreadReplies(@Payload() payload: { userId: string; messageId: string }) {
    return this.messageService.getThreadReplies(payload.messageId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_EDIT)
  async messageEdit(
    @Payload() payload: { userId: string; id: string; content: string; authRole?: string },
  ) {
    return this.messageService.editMessage(payload.id, payload.userId, payload.content, payload.authRole);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_DELETE)
  async messageDelete(@Payload() payload: { userId: string; id: string; authRole: string }) {
    return this.messageService.deleteMessage(payload.id, payload.userId, payload.authRole);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_REACT)
  async messageReact(@Payload() payload: { userId: string; id: string; emoji: string }) {
    return this.messageService.addReaction(payload.id, payload.userId, payload.emoji);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_PIN)
  async messagePin(
    @Payload() payload: { userId: string; orgId: string; id: string; channelId: string },
  ) {
    return this.messageService.pinMessage(
      payload.id,
      payload.channelId,
      payload.userId,
      payload.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_UNPIN)
  async messageUnpin(
    @Payload() payload: { userId: string; orgId: string; id: string; channelId: string },
  ) {
    return this.messageService.unpinMessage(
      payload.id,
      payload.channelId,
      payload.userId,
      payload.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_SEARCH)
  async messageSearch(
    @Payload()
    payload: { userId: string; orgId: string; q: string; channelId?: string },
  ) {
    return this.messageService.searchMessages(payload.orgId, payload.userId, payload.q, payload.channelId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_GET_PINNED)
  async messagePinned(@Payload() payload: { userId: string; channelId: string }) {
    return this.messageService.getPinnedMessages(payload.channelId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_UPLOAD)
  async messageUpload(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      channelId: string;
      fileName: string;
      fileSize?: number;
      fileType?: string;
      storagePath: string;
      thumbnail?: string;
      parentId?: string;
    },
  ) {
    return this.messageService.sendMessage({
      channelId: payload.channelId,
      userId: payload.userId,
      organizationId: payload.orgId,
      parentId: payload.parentId,
      attachments: [
        {
          fileName: payload.fileName,
          fileSize: payload.fileSize,
          fileType: payload.fileType,
          storagePath: payload.storagePath,
          thumbnail: payload.thumbnail,
        },
      ],
    });
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_GET_ATTACHMENT)
  async messageGetAttachment(
    @Payload() payload: { userId: string; messageId: string; attachmentId: string },
  ) {
    return this.messageService.getAttachmentForDownload(
      payload.attachmentId,
      payload.messageId,
      payload.userId,
    );
  }

  // ─── Voice MessagePatterns ─────────────────────────────────────────────────────

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_CREATE_ROOM)
  async voiceCreateRoom(
    @Payload()
    payload: { userId: string; orgId: string; channelId: string; name: string },
  ) {
    return this.voiceService.createRoom(
      payload.channelId,
      payload.orgId,
      payload.name,
      payload.userId,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_JOIN)
  async voiceJoin(
    @Payload()
    payload: { userId: string; userName: string; authRole: string; roomId: string },
  ) {
    return this.voiceService.joinRoom(
      payload.roomId,
      payload.userId,
      payload.userName,
      payload.authRole,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LEAVE)
  async voiceLeave(@Payload() payload: { userId: string; roomId: string }) {
    return this.voiceService.leaveRoom(payload.roomId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LEAVE_ALL)
  async voiceLeaveAll(@Payload() payload: { userId: string }) {
    return this.voiceService.leaveAllActiveVoiceRoomsForUser(payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_END_ROOM)
  async voiceEndRoom(
    @Payload() payload: { userId: string; authRole: string; roomId: string },
  ) {
    return this.voiceService.endRoom(payload.roomId, payload.userId, payload.authRole);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_MUTE_PARTICIPANT)
  async voiceMuteParticipant(
    @Payload()
    payload: {
      roomId: string;
      targetUserId: string;
      requesterId: string;
      authRole: string;
    },
  ) {
    return this.voiceService.muteParticipant(
      payload.roomId,
      payload.targetUserId,
      payload.requesterId,
      payload.authRole,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LIST_PARTICIPANTS)
  async voiceListParticipants(@Payload() payload: { roomId: string }) {
    return this.voiceService.listParticipants(payload.roomId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LIST_BY_CHANNEL)
  async voiceListByChannel(@Payload() payload: { userId: string; channelId: string }) {
    return this.voiceService.listActiveVoiceRoomsForChannel(payload.channelId, payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_ACTIVITY_ORG)
  async voiceActivityOrg(@Payload() payload: { userId: string; orgId: string }) {
    return this.voiceService.listVoiceActivityForOrg(payload.userId, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_SCREEN_SHARE_UPDATE)
  async voiceScreenShareUpdate(
    @Payload() payload: { userId: string; roomId: string; isSharing: boolean },
  ) {
    return this.voiceService.updateScreenShare(payload.roomId, payload.userId, payload.isSharing);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_DIAGNOSTIC)
  async voiceDiagnostic(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      roomId: string;
      selectedPairType?: string;
      localCandidateType?: string;
      remoteCandidateType?: string;
      protocol?: string;
      rttMs?: number;
      jitterMs?: number;
      packetLossPct?: number;
      bitrateKbps?: number;
      networkType?: string;
      iceConnectionState?: string;
      notes?: string;
    },
  ) {
    return this.voiceService.recordIceDiagnostic(payload);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_START_DM)
  async voiceStartDm(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      userName: string;
      authRole: string;
      targetUserId: string;
    },
  ) {
    const dmChannel = await this.channelService.getOrCreateDM(
      payload.userId,
      payload.targetUserId,
      payload.orgId,
    );

    const { roomId } = await this.voiceService.createRoom(
      dmChannel.id,
      payload.orgId,
      'DM Call',
      payload.userId,
    );
    return this.voiceService.joinRoom(roomId, payload.userId, payload.userName, payload.authRole);
  }

  @MessagePattern(NATS_PATTERNS.COMM.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const channels = await this.channelRepo.find({ where: { organizationId: orgId } });
    const channelIds = channels.map((c) => c.id);
    const [members, messages, voiceRooms] = await Promise.all([
      channelIds.length
        ? this.channelMemberRepo.find({ where: { channelId: In(channelIds) } })
        : [],
      channelIds.length
        ? this.messageRepo.find({ where: { channelId: In(channelIds) }, take: 5000 })
        : [],
      this.voiceRoomRepo.find({ where: { organizationId: orgId } }),
    ]);
    return {
      channels,
      members,
      messages,
      voiceRooms,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.COMM.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const channels = await this.channelRepo.find({
      where: { organizationId: orgId },
      select: ['id'],
    });
    const channelIds = channels.map((c) => c.id);
    const roomIds = (
      await this.voiceRoomRepo.find({ where: { organizationId: orgId }, select: ['id'] })
    ).map((r) => r.id);
    if (roomIds.length > 0) {
      await this.voiceParticipantRepo.delete({ roomId: In(roomIds) });
    }
    await this.voiceRoomRepo.delete({ organizationId: orgId });
    if (channelIds.length > 0) {
      const messageIds = (
        await this.messageRepo.find({ where: { channelId: In(channelIds) }, select: ['id'] })
      ).map((m) => m.id);
      if (messageIds.length > 0) {
        await this.attachmentRepo.delete({ messageId: In(messageIds) });
      }
      await this.messageRepo.delete({ channelId: In(channelIds) });
      await this.channelMemberRepo.delete({ channelId: In(channelIds) });
    }
    const result = await this.channelRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      channelsRemoved: result.affected ?? 0,
    };
  }
}

/** Inline slugify so the controller file is self-contained for event payload processing. */
function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '');
}
