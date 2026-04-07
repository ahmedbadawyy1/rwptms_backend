import { Body, Controller, Inject, Post } from '@nestjs/common';
import { ClientProxy, EventPattern, Payload } from '@nestjs/microservices';
import Redis from 'ioredis';
import { EventsGateway } from './events.gateway';

@Controller()
export class EventsController {
  constructor(
    private readonly gateway: EventsGateway,
    @Inject('REDIS') private readonly redis: Redis,
    @Inject('COMM_SERVICE') private readonly commClient: ClientProxy,
  ) {}

  // ─── Existing productivity events ────────────────────────────────────────

  @EventPattern('employee.checked_in')
  handleEmployeeCheckedIn(@Payload() event: { orgId: string }): void {
    if (!event?.orgId) return;
    this.gateway.server
      .to(`org:${event.orgId}`)
      .emit('employee:checkin', event);
  }

  @EventPattern('employee.checked_out')
  handleEmployeeCheckedOut(@Payload() event: { orgId: string }): void {
    if (!event?.orgId) return;
    this.gateway.server
      .to(`org:${event.orgId}`)
      .emit('employee:checkout', event);
  }

  @EventPattern('employee.status')
  handleEmployeeStatus(
    @Payload()
    event: {
      orgId: string;
      userId: string;
      status: string;
      currentApp?: string | null;
    },
  ): void {
    if (!event?.orgId || !event?.userId) return;
    this.gateway.server.to(`org:${event.orgId}`).emit('employee:status', {
      userId: event.userId,
      status: event.status,
      currentApp: event.currentApp,
      ts: Date.now(),
    });
  }

  @EventPattern('task.status_changed')
  handleTaskStatusChanged(@Payload() event: { projectId: string }): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('task:status_changed', event);
  }

  @EventPattern('task.comment_added')
  handleTaskCommentAdded(@Payload() event: { projectId: string }): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('task:comment_added', event);
  }

  @EventPattern('task.assigned')
  handleTaskAssigned(@Payload() event: { assigneeId: string }): void {
    if (!event?.assigneeId) return;
    this.gateway.server
      .to(`user:${event.assigneeId}`)
      .emit('task:assigned', event);
  }

  @EventPattern('kpi.alert_triggered')
  handleKpiAlert(@Payload() event: { managerId: string }): void {
    if (!event?.managerId) return;
    this.gateway.server
      .to(`manager:${event.managerId}`)
      .emit('kpi:alert', event);
  }

  @EventPattern('report.export_ready')
  handleReportExportReady(@Payload() event: { userId: string }): void {
    if (!event?.userId) return;
    this.gateway.server
      .to(`user:${event.userId}`)
      .emit('report:export_ready', event);
  }

  @EventPattern('notification.created')
  handleNotificationCreated(
    @Payload() event: { userId: string; notification: unknown },
  ): void {
    if (!event?.userId) return;
    this.gateway.server
      .to(`user:${event.userId}`)
      .emit('notification:new', event.notification);
  }

  @EventPattern('policy.updated')
  handlePolicyUpdated(
    @Payload() event: { orgId: string; newPolicy: unknown },
  ): void {
    if (!event?.orgId) return;
    this.gateway.server
      .to(`org:${event.orgId}`)
      .emit('policy:updated', event.newPolicy);
  }

  @EventPattern('agent.deregistered')
  async handleAgentDeregistered(
    @Payload() event: { userId: string },
  ): Promise<void> {
    if (!event?.userId) return;
    const socketId = await this.redis.get(`socket:${event.userId}`);
    if (!socketId) return;
    const socket = this.gateway.server.sockets.sockets.get(socketId);
    if (socket) {
      socket.disconnect(true);
    }
  }

  @EventPattern('task.created')
  async handleTaskCreated(
    @Payload()
    event: {
      projectId: string;
      creatorId?: string;
      assigneeId?: string;
    },
  ): Promise<void> {
    if (!event?.projectId) return;
    const userIds = [event.creatorId, event.assigneeId].filter(
      (id): id is string => typeof id === 'string' && !!id,
    );
    for (const userId of userIds) {
      const socketId = await this.redis.get(`socket:${userId}`);
      if (socketId) {
        this.gateway.server
          .in(socketId)
          .socketsJoin(`project:${event.projectId}`);
      }
    }
  }

  @Post('rooms/join')
  async joinRoom(
    @Body()
    body: {
      userId: string;
      projectId: string;
    },
  ): Promise<{ joined: boolean }> {
    const socketId = await this.redis.get(`socket:${body.userId}`);
    if (!socketId) {
      return { joined: false };
    }
    this.gateway.server.in(socketId).socketsJoin(`project:${body.projectId}`);
    return { joined: true };
  }

  // ─── Communication: text chat events ─────────────────────────────────────

  @EventPattern('comm.message.sent')
  handleMessageSent(
    @Payload() event: { message: unknown; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('message:new', event);
  }

  @EventPattern('comm.message.edited')
  handleMessageEdited(
    @Payload() event: { messageId: string; content: string; editedAt: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('message:edited', { messageId: event.messageId, content: event.content, editedAt: event.editedAt });
  }

  @EventPattern('comm.message.deleted')
  handleMessageDeleted(
    @Payload() event: { messageId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('message:deleted', { messageId: event.messageId });
  }

  @EventPattern('comm.message.reaction')
  handleMessageReaction(
    @Payload() event: { messageId: string; reactions: unknown; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('message:reaction', { messageId: event.messageId, reactions: event.reactions });
  }

  @EventPattern('comm.mention.created')
  handleMentionCreated(
    @Payload() event: { message: unknown; channelId: string; toUserId: string; fromUserId: string },
  ): void {
    if (!event?.toUserId) return;
    this.gateway.server
      .to(`user:${event.toUserId}`)
      .emit('mention:new', { message: event.message, channelId: event.channelId, fromUser: event.fromUserId });
  }

  // ─── Communication: voice events ─────────────────────────────────────────

  @EventPattern('comm.voice.room_created')
  handleVoiceRoomCreated(
    @Payload() event: { room: unknown; channelId: string; createdBy: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:room_created', event);
  }

  @EventPattern('comm.voice.user_joined')
  handleVoiceUserJoined(
    @Payload() event: { userId: string; roomId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:user_joined', { userId: event.userId, roomId: event.roomId });
  }

  @EventPattern('comm.voice.user_left')
  handleVoiceUserLeft(
    @Payload() event: { userId: string; roomId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:user_left', { userId: event.userId, roomId: event.roomId });
  }

  @EventPattern('comm.voice.room_ended')
  handleVoiceRoomEnded(
    @Payload() event: { roomId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:room_ended', { roomId: event.roomId });
  }

  @EventPattern('comm.voice.screen_share_started')
  handleScreenShareStarted(
    @Payload() event: { userId: string; roomId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    // Already broadcast in events.gateway.ts on first socket emit;
    // this handler covers participants not yet connected via Socket.io (e.g. reconnections)
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:screen_share_started', {
        userId: event.userId,
        roomId: event.roomId,
      });
  }

  @EventPattern('comm.voice.screen_share_stopped')
  handleScreenShareStopped(
    @Payload() event: { userId: string; roomId: string; channelId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('voice:screen_share_stopped', {
        userId: event.userId,
        roomId: event.roomId,
      });
  }
}
