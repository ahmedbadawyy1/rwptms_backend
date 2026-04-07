import { Body, Controller, Post } from '@nestjs/common';
import { EventPattern, MessagePattern, Payload } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { ChannelService } from './services/channel.service';
import { MessageService } from './services/message.service';
import { VoiceService } from './services/voice.service';

@Controller()
export class CommSvcController {
  constructor(
    private readonly channelService: ChannelService,
    private readonly messageService: MessageService,
    private readonly voiceService: VoiceService,
  ) {}

  // ─── NATS event listeners — auto channel creation ───────────────────────

  @EventPattern('user.registered')
  async onOrgCreated(
    @Payload() event: { orgId: string; userId: string },
  ): Promise<void> {
    if (!event?.orgId || !event?.userId) return;
    await this.channelService.createSystemChannel({
      orgId: event.orgId,
      name: 'general',
      type: 'general',
      createdBy: event.userId,
    });
    await this.channelService.createSystemChannel({
      orgId: event.orgId,
      name: 'announcements',
      type: 'general',
      isReadonly: true,
      createdBy: event.userId,
    });
  }

  @EventPattern('team.created')
  async onTeamCreated(
    @Payload()
    event: { teamId: string; teamName: string; orgId: string; memberIds: string[]; createdBy: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.orgId) return;
    const channel = await this.channelService.createSystemChannel({
      orgId: event.orgId,
      name: `team-${event.teamName.toLowerCase().replace(/\s+/g, '-')}`,
      type: 'team',
      teamId: event.teamId,
      createdBy: event.createdBy,
    });
    for (const userId of event.memberIds ?? []) {
      await this.channelService.addMember(channel.id, userId);
    }
  }

  @EventPattern('team.member_added')
  async onTeamMemberAdded(
    @Payload() event: { teamId: string; userId: string; orgId: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.userId) return;
    const channels = await this.channelService.listChannels(event.userId, event.orgId);
    const teamChannel = channels.find((c) => c.type === 'team' && (c as unknown as { teamId?: string }).teamId === event.teamId);
    if (teamChannel) {
      await this.channelService.addMember(teamChannel.id, event.userId);
    }
  }

  @EventPattern('team.member_removed')
  async onTeamMemberRemoved(
    @Payload() event: { teamId: string; userId: string; orgId: string },
  ): Promise<void> {
    if (!event?.teamId || !event?.userId) return;
    // Channel stays with history; member loses access
    const channels = await this.channelService.listChannels(event.userId, event.orgId);
    const teamChannel = channels.find((c) => c.type === 'team' && (c as unknown as { teamId?: string }).teamId === event.teamId);
    if (teamChannel) {
      await this.channelService.removeMember(teamChannel.id, event.userId);
    }
  }

  @EventPattern('team.deleted')
  async onTeamDeleted(
    @Payload() event: { teamId: string; orgId: string },
  ): Promise<void> {
    if (!event?.teamId) return;
    // Archive is handled by team channel slug lookup — simple best-effort
  }

  @EventPattern('user.deactivated')
  async onUserDeactivated(
    @Payload() event: { userId: string; orgId: string },
  ): Promise<void> {
    if (!event?.userId) return;
    const channelIds = await this.channelService.getUserChannelIds(event.userId);
    for (const channelId of channelIds) {
      await this.channelService.removeMember(channelId, event.userId);
    }
  }

  // ─── Livekit webhook ────────────────────────────────────────────────────

  @Post('livekit/webhook')
  async handleLivekitWebhook(@Body() body: Record<string, unknown>): Promise<{ ok: boolean }> {
    await this.voiceService.handleWebhook(body as { event: string; room?: { name: string }; participant?: { identity: string } });
    return { ok: true };
  }

  // ─── Channel MessagePatterns ─────────────────────────────────────────────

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
  async channelGet(@Payload() payload: { userId: string; id: string }) {
    return this.channelService.getChannel(payload.id, payload.userId);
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

  // ─── Message MessagePatterns ──────────────────────────────────────────────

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
    @Payload() payload: { userId: string; id: string; content: string },
  ) {
    return this.messageService.editMessage(payload.id, payload.userId, payload.content);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_DELETE)
  async messageDelete(
    @Payload() payload: { userId: string; id: string; authRole: string },
  ) {
    return this.messageService.deleteMessage(payload.id, payload.userId, payload.authRole);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_REACT)
  async messageReact(
    @Payload() payload: { userId: string; id: string; emoji: string },
  ) {
    return this.messageService.addReaction(payload.id, payload.userId, payload.emoji);
  }

  @MessagePattern(NATS_PATTERNS.COMM.MESSAGE_PIN)
  async messagePin(@Payload() payload: { userId: string; id: string; channelId: string }) {
    return this.messageService.pinMessage(payload.id, payload.channelId);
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
      /** Reply thread: root message id in this channel (optional). */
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

  // ─── Voice MessagePatterns ────────────────────────────────────────────────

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

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LIST_PARTICIPANTS)
  async voiceListParticipants(@Payload() payload: { roomId: string }) {
    return this.voiceService.listParticipants(payload.roomId);
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_LIST_BY_CHANNEL)
  async voiceListByChannel(
    @Payload() payload: { userId: string; channelId: string },
  ) {
    return this.voiceService.listActiveVoiceRoomsForChannel(
      payload.channelId,
      payload.userId,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_ACTIVITY_ORG)
  async voiceActivityOrg(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    return this.voiceService.listVoiceActivityForOrg(
      payload.userId,
      payload.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_SCREEN_SHARE_UPDATE)
  async voiceScreenShareUpdate(
    @Payload() payload: { userId: string; roomId: string; isSharing: boolean },
  ) {
    return this.voiceService.updateScreenShare(
      payload.roomId,
      payload.userId,
      payload.isSharing,
    );
  }

  @MessagePattern(NATS_PATTERNS.COMM.VOICE_START_DM)
  async voiceStartDm(
    @Payload() payload: { userId: string; orgId: string; userName: string; authRole: string; targetUserId: string },
  ) {
    const dmChannelName = `dm-${[payload.userId, payload.targetUserId].sort().join('-')}`;
    const allChannels = await this.channelService.listChannels(payload.userId, payload.orgId);
    let dmChannel = allChannels.find((c) => c.slug === dmChannelName);

    if (!dmChannel) {
      const created = await this.channelService.createSystemChannel({
        orgId: payload.orgId,
        name: dmChannelName,
        type: 'direct',
        createdBy: payload.userId,
      });
      await this.channelService.addMember(created.id, payload.userId);
      await this.channelService.addMember(created.id, payload.targetUserId);
      dmChannel = { ...created, unreadCount: 0 };
    }

    const { roomId } = await this.voiceService.createRoom(
      dmChannel.id,
      payload.orgId,
      'DM Call',
      payload.userId,
    );
    return this.voiceService.joinRoom(roomId, payload.userId, payload.userName, payload.authRole);
  }
}
