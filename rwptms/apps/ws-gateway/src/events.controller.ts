import { Body, Controller, Inject, Post } from '@nestjs/common';
import { ClientProxy, EventPattern, Payload } from '@nestjs/microservices';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { EventsGateway } from './events.gateway';
import { WsJoinRoomResponseDto } from './dto/responses.dto';

class JoinRoomDto {
  userId!: string;
  projectId!: string;
}

@ApiTags('WS Gateway')
@Controller()
export class EventsController {
  constructor(
    private readonly gateway: EventsGateway,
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
      agentRunning?: boolean;
      lastHeartbeatAt?: string | null;
      checkedIn?: boolean;
    },
  ): void {
    if (!event?.orgId || !event?.userId) return;
    this.gateway.server.to(`org:${event.orgId}`).emit('employee:status', {
      userId: event.userId,
      status: event.status,
      currentApp: event.currentApp,
      agentRunning: event.agentRunning,
      lastHeartbeatAt: event.lastHeartbeatAt,
      checkedIn: event.checkedIn,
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

  /** Canonical status event from task-svc; also fan-out as task:status_changed for board clients. */
  @EventPattern('issue.status_changed')
  handleIssueStatusChanged(
    @Payload()
    event: {
      projectId?: string;
      issueId?: string;
      orgId?: string;
      fromStatus?: string;
      toStatus?: string;
      userId?: string;
    },
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:status_changed', event);
    this.gateway.server.to(`project:${event.projectId}`).emit('task:status_changed', {
      ...event,
      taskId: event.issueId,
      projectId: event.projectId,
      status: event.toStatus,
    });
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
  handleKpiAlert(
    @Payload() event: { managerId?: string; orgId?: string; userId?: string },
  ): void {
    if (event?.managerId) {
      this.gateway.server.to(`manager:${event.managerId}`).emit('kpi:alert', event);
    }
    if (event?.orgId) {
      this.gateway.server.to(`org:${event.orgId}`).emit('kpi:alert', event);
    }
    if (event?.userId) {
      this.gateway.server.to(`user:${event.userId}`).emit('kpi:alert', event);
    }
  }

  @EventPattern('report.export_ready')
  handleReportExportReady(@Payload() event: { userId: string }): void {
    if (!event?.userId) return;
    this.gateway.server
      .to(`user:${event.userId}`)
      .emit('report:export_ready', event);
  }

  @EventPattern('report.daily_summary_ready')
  handleDailySummaryReady(@Payload() event: { userId: string }): void {
    if (!event?.userId) return;
    this.gateway.server
      .to(`user:${event.userId}`)
      .emit('report:daily_summary_ready', event);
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
  handleAgentDeregistered(@Payload() event: { userId: string }): void {
    if (!event?.userId) return;
    void this.gateway.server
      .in(`user:${event.userId}`)
      .disconnectSockets(true);
  }

  @EventPattern('task.created')
  handleTaskCreated(
    @Payload()
    event: {
      projectId: string;
      creatorId?: string;
      assigneeId?: string;
    },
  ): void {
    if (!event?.projectId) return;
    const userIds = [event.creatorId, event.assigneeId].filter(
      (id): id is string => typeof id === 'string' && !!id,
    );
    for (const userId of userIds) {
      this.gateway.server
        .in(`user:${userId}`)
        .socketsJoin(`project:${event.projectId}`);
    }
  }

  @Post('rooms/join')
  @ApiOperation({ summary: 'Join a user socket to a project room' })
  @ApiBody({ type: JoinRoomDto })
  @ApiResponse({
    status: 201,
    description: 'Join result returned',
    type: WsJoinRoomResponseDto,
  })
  async joinRoom(
    @Body()
    body: JoinRoomDto,
  ): Promise<{ joined: boolean }> {
    const targets = await this.gateway.server
      .in(`user:${body.userId}`)
      .fetchSockets();
    if (targets.length === 0) {
      return { joined: false };
    }
    this.gateway.server
      .in(`user:${body.userId}`)
      .socketsJoin(`project:${body.projectId}`);
    return { joined: true };
  }

  // ─── Communication: channel lifecycle events ─────────────────────────────

  @EventPattern('comm.channel.created')
  handleChannelCreated(
    @Payload() event: { channel: unknown; orgId: string },
  ): void {
    if (!event?.orgId) return;
    this.gateway.server
      .to(`org:${event.orgId}`)
      .emit('channel:created', { channel: event.channel });
  }

  @EventPattern('comm.channel.updated')
  handleChannelUpdated(
    @Payload() event: { channelId: string; channel: unknown; orgId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('channel:updated', { channelId: event.channelId, channel: event.channel });
    if (event.orgId) {
      this.gateway.server
        .to(`org:${event.orgId}`)
        .emit('channel:updated', { channelId: event.channelId, channel: event.channel });
    }
  }

  @EventPattern('comm.channel.archived')
  handleChannelArchived(
    @Payload() event: { channelId: string; orgId: string },
  ): void {
    if (!event?.orgId) return;
    this.gateway.server
      .to(`org:${event.orgId}`)
      .emit('channel:archived', { channelId: event.channelId });
  }

  @EventPattern('comm.member.added')
  handleMemberAdded(
    @Payload() event: { channelId: string; userId: string; role: string; orgId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('member:added', { userId: event.userId, role: event.role });

    this.gateway.server
      .in(`user:${event.userId}`)
      .socketsJoin(`channel:${event.channelId}`);
  }

  @EventPattern('comm.member.removed')
  handleMemberRemoved(
    @Payload() event: { channelId: string; userId: string; orgId: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server
      .to(`channel:${event.channelId}`)
      .emit('member:removed', { userId: event.userId });

    this.gateway.server
      .in(`user:${event.userId}`)
      .socketsLeave(`channel:${event.channelId}`);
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

  /** Alias used by comm-svc when emitting mention notifications (spec: `comm.mention.new`). */
  @EventPattern('comm.mention.new')
  handleMentionNew(
    @Payload()
    event: {
      mentionedUserId?: string;
      toUserId?: string;
      message?: unknown;
      channelId?: string;
      senderUserId?: string;
      fromUserId?: string;
    },
  ): void {
    const uid = event?.mentionedUserId ?? event?.toUserId;
    if (!uid) return;
    this.gateway.server.to(`user:${uid}`).emit('mention:new', {
      message: event.message,
      channelId: event.channelId,
      fromUser: event.senderUserId ?? event.fromUserId,
    });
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
    @Payload()
    event: { userId: string; roomId: string; channelId: string; userName?: string },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server.to(`channel:${event.channelId}`).emit('voice:user_joined', {
      userId: event.userId,
      roomId: event.roomId,
      ...(event.userName != null ? { userName: event.userName } : {}),
    });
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

  @EventPattern('comm.voice.user_muted')
  handleVoiceUserMuted(
    @Payload()
    event: {
      userId: string;
      roomId: string;
      channelId: string;
      isMuted?: boolean;
    },
  ): void {
    if (!event?.channelId) return;
    this.gateway.server.to(`channel:${event.channelId}`).emit('voice:user_muted', {
      userId: event.userId,
      roomId: event.roomId,
      isMuted: event.isMuted ?? true,
    });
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

  // ─── §11 — Project management (issues / sprints) → project:{projectId} ───

  @EventPattern('issue.created')
  handleIssueCreated(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:created', event);
  }

  @EventPattern('issue.assignee_changed')
  handleIssueAssigneeChanged(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:assignee_changed', event);
  }

  @EventPattern('issue.updated')
  handleIssueUpdated(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:updated', event);
  }

  @EventPattern('issue.deleted')
  handleIssueDeleted(
    @Payload() event: { projectId?: string; issueId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:deleted', event);
  }

  @EventPattern('issue.commented')
  handleIssueCommented(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:commented', event);
  }

  /** JP-082 — same payload as issue.commented; distinct event for automation-aligned clients */
  @EventPattern('issue.comment_added')
  handleIssueCommentAdded(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('issue:comment_added', event);
  }

  @EventPattern('sprint.started')
  handleSprintStarted(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('sprint:started', event);
  }

  @EventPattern('sprint.completed')
  handleSprintCompleted(
    @Payload() event: { projectId?: string } & Record<string, unknown>,
  ): void {
    if (!event?.projectId) return;
    this.gateway.server
      .to(`project:${event.projectId}`)
      .emit('sprint:completed', event);
  }

  @EventPattern('issue.ranked')
  handleIssueRanked(
    @Payload()
    event: {
      projectId?: string;
      issueId?: string;
      newRank?: number;
      sprintId?: string | null;
    },
  ): void {
    if (!event?.projectId) return;
    this.gateway.server.to(`project:${event.projectId}`).emit('issue:ranked', {
      issueId: event.issueId,
      newRank: event.newRank,
      sprintId: event.sprintId ?? null,
    });
  }
}
