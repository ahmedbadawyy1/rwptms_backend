import { Controller, Logger } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';
import { AutomationService } from '../services/automation.service';
import { AutomationTrigger } from '../constants/automation';

/**
 * Listens to cross-service NATS events (task-svc) and enqueues automation jobs.
 */
@Controller()
export class AutomationEventsController {
  private readonly logger = new Logger(AutomationEventsController.name);

  constructor(private readonly automation: AutomationService) {}

  @EventPattern('issue.created')
  async onIssueCreated(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      createdBy?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(AutomationTrigger.ISSUE_CREATED, {
        projectId: payload.projectId,
        orgId: payload.orgId,
        issueId: payload.issueId,
        actorUserId: payload.createdBy,
      });
    } catch (e) {
      this.logger.warn(`issue.created automation: ${String(e)}`);
    }
  }

  @EventPattern('issue.updated')
  async onIssueUpdated(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      userId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(AutomationTrigger.ISSUE_UPDATED, {
        projectId: payload.projectId,
        orgId: payload.orgId,
        issueId: payload.issueId,
        actorUserId: payload.userId,
      });
    } catch (e) {
      this.logger.warn(`issue.updated automation: ${String(e)}`);
    }
  }

  @EventPattern('issue.status_changed')
  async onStatusChanged(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      fromStatus?: string;
      toStatus?: string;
      userId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(AutomationTrigger.STATUS_CHANGED, {
        projectId: payload.projectId,
        orgId: payload.orgId,
        issueId: payload.issueId,
        actorUserId: payload.userId,
        triggerContext: {
          toStatus: payload.toStatus,
          fromStatus: payload.fromStatus,
        },
      });
    } catch (e) {
      this.logger.warn(`issue.status_changed automation: ${String(e)}`);
    }
  }

  @EventPattern('issue.comment_added')
  async onCommentAdded(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      userId?: string;
      commentId?: string;
      contentPreview?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(AutomationTrigger.COMMENT_ADDED, {
        projectId: payload.projectId,
        orgId: payload.orgId,
        issueId: payload.issueId,
        actorUserId: payload.userId,
        triggerContext: {
          commentId: payload.commentId,
          contentPreview: payload.contentPreview ?? '',
        },
      });
    } catch (e) {
      this.logger.warn(`issue.comment_added automation: ${String(e)}`);
    }
  }

  @EventPattern('issue.assignee_changed')
  async onAssigneeChanged(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      fromAssigneeId?: string | null;
      toAssigneeId?: string | null;
      userId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(
        AutomationTrigger.ASSIGNEE_CHANGED,
        {
          projectId: payload.projectId,
          orgId: payload.orgId,
          issueId: payload.issueId,
          actorUserId: payload.userId,
          triggerContext: {
            fromAssigneeId: payload.fromAssigneeId,
            toAssigneeId: payload.toAssigneeId,
          },
        },
      );
    } catch (e) {
      this.logger.warn(`issue.assignee_changed automation: ${String(e)}`);
    }
  }

  @EventPattern('issue.priority_changed')
  async onPriorityChanged(
    @Payload()
    payload: {
      issueId?: string;
      projectId?: string;
      orgId?: string;
      fromPriority?: string;
      toPriority?: string;
      userId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.issueId || !payload.orgId) return;
      await this.automation.queueForTrigger(
        AutomationTrigger.PRIORITY_CHANGED,
        {
          projectId: payload.projectId,
          orgId: payload.orgId,
          issueId: payload.issueId,
          actorUserId: payload.userId,
          triggerContext: {
            fromPriority: payload.fromPriority,
            toPriority: payload.toPriority,
          },
        },
      );
    } catch (e) {
      this.logger.warn(`issue.priority_changed automation: ${String(e)}`);
    }
  }

  @EventPattern('sprint.started')
  async onSprintStarted(
    @Payload()
    payload: {
      projectId?: string;
      sprintId?: string;
      orgId?: string;
      actorUserId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.orgId || !payload.sprintId) return;
      await this.automation.queueForTrigger(AutomationTrigger.SPRINT_STARTED, {
        projectId: payload.projectId,
        orgId: payload.orgId,
        sprintId: payload.sprintId,
        actorUserId: payload.actorUserId,
      });
    } catch (e) {
      this.logger.warn(`sprint.started automation: ${String(e)}`);
    }
  }

  @EventPattern('sprint.completed')
  async onSprintCompleted(
    @Payload()
    payload: {
      projectId?: string;
      sprintId?: string;
      orgId?: string;
      actorUserId?: string;
    },
  ) {
    try {
      if (!payload.projectId || !payload.orgId || !payload.sprintId) return;
      await this.automation.queueForTrigger(
        AutomationTrigger.SPRINT_COMPLETED,
        {
          projectId: payload.projectId,
          orgId: payload.orgId,
          sprintId: payload.sprintId,
          actorUserId: payload.actorUserId,
        },
      );
    } catch (e) {
      this.logger.warn(`sprint.completed automation: ${String(e)}`);
    }
  }
}
