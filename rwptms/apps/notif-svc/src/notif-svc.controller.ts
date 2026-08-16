import { Controller, Inject, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EventPattern, MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import {
  getPublicAppUrl,
  getRequiredConfig,
  joinUrl,
  NATS_PATTERNS,
  WebhookEvent,
  WebhookEventLegacyMap,
  assertNatsInternalCaller,
} from '@rwptms/shared';
import { NotificationService } from './services/notification.service';
import {
  EmailService,
  type EmployeeDailyDigestContext,
  type ManagerDailyDigestContext,
  type ManagerDigestEmployeeRow,
  employeeStatusVisuals,
  fairnessConfidenceNote,
} from './services/email.service';
import { WebhookService } from './services/webhook.service';
import { Notification, Webhook, WebhookDelivery } from './entities';
import type { NotificationType } from './entities/notification.entity';

@Controller()
export class NotifSvcController {
  private readonly logger = new Logger(NotifSvcController.name);

  constructor(
    private readonly notifService: NotificationService,
    private readonly emailService: EmailService,
    private readonly webhookService: WebhookService,
    private readonly config: ConfigService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    @Inject('TASK_SERVICE') private readonly taskClient: ClientProxy,
    @Inject('PROJECT_SERVICE') private readonly projectClient: ClientProxy,
    @InjectRepository(Notification) private readonly notificationRepo: Repository<Notification>,
    @InjectRepository(Webhook) private readonly webhookRepo: Repository<Webhook>,
    @InjectRepository(WebhookDelivery) private readonly deliveryRepo: Repository<WebhookDelivery>,
  ) {}

  private async fanOutWebhooks(
    orgId: string,
    canonicalEvent: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    const legacyEvent = Object.entries(WebhookEventLegacyMap).find(
      ([, v]) => v === canonicalEvent,
    )?.[0];
    const webhooks = await this.webhookService.listByOrg(orgId);
    for (const w of webhooks) {
      const subscribed =
        w.events?.includes(canonicalEvent) ||
        (legacyEvent != null && w.events?.includes(legacyEvent));
      if (!subscribed) continue;
      await this.webhookService.deliverWebhook(w.id, canonicalEvent, payload);
      if (legacyEvent && legacyEvent !== canonicalEvent) {
        await this.webhookService.deliverWebhook(w.id, legacyEvent, payload);
      }
    }
  }

  private getPublicAppUrl(): string {
    return (
      getPublicAppUrl(this.config) ??
      getRequiredConfig(this.config, 'PUBLIC_APP_URL', {
        productionOnly: true,
        fallback: 'http://localhost:5173',
      })
    );
  }

  private formatUserDisplayName(profile: {
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
  } | null): string {
    if (!profile) return 'An employee';
    const name = [profile.firstName, profile.lastName]
      .filter((v) => Boolean(v?.trim()))
      .join(' ')
      .trim();
    if (name) return name;
    if (profile.email?.trim()) {
      return profile.email.split('@')[0] ?? profile.email;
    }
    return 'An employee';
  }

  private async resolveSubmitterName(
    orgId: string,
    userId: string,
  ): Promise<string> {
    try {
      const profile = (await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LOOKUP_USER_PROFILE, { orgId, userId })
          .pipe(catchError(() => of(null))),
      )) as {
        firstName?: string | null;
        lastName?: string | null;
        email?: string | null;
      } | null;
      return this.formatUserDisplayName(profile);
    } catch {
      return 'An employee';
    }
  }

  private async notifyManagersPendingReview(input: {
    orgId: string;
    employeeUserId: string;
    referenceType: 'leave_request' | 'attendance_dispute' | 'timesheet_period';
    referenceId: string;
    notificationType: NotificationType;
    title: string;
    body: string;
    emailSubject: string;
    emailSummaryLine: string;
    reviewUrlPath: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    const recipientsRes = (await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_ORG_MANAGERS, { orgId: input.orgId })
        .pipe(
          catchError(() =>
            of({ recipients: [] as { id: string; email: string }[] }),
          ),
        ),
    )) as {
      recipients?: { id: string; email: string }[];
    };
    const recipients = recipientsRes?.recipients ?? [];
    if (recipients.length === 0) {
      this.logger.warn(
        `pending_review skipped (no managers) org=${input.orgId} ref=${input.referenceType}:${input.referenceId}`,
      );
      return;
    }

    const employeeName = await this.resolveSubmitterName(
      input.orgId,
      input.employeeUserId,
    );
    const reviewUrl = joinUrl(this.getPublicAppUrl(), input.reviewUrlPath);

    for (const recipient of recipients) {
      try {
        const pref = await this.notifService.getOrCreatePreferences(recipient.id);
        if (pref.inAppEnabled) {
          await this.notifService.create(
            recipient.id,
            input.orgId,
            input.notificationType,
            input.title,
            input.body,
            input.referenceType,
            input.referenceId,
            {
              employeeUserId: input.employeeUserId,
              employeeName,
              reviewUrl,
              ...(input.data ?? {}),
            },
          );
        }
        if (pref.emailEnabled && recipient.email?.trim()) {
          await this.emailService.sendManagerPendingReviewEmail(
            recipient.email,
            input.emailSubject,
            employeeName,
            input.emailSummaryLine,
            reviewUrl,
          );
        }
      } catch (err) {
        this.logger.warn(
          `pending_review notify failed recipient=${recipient.id} org=${input.orgId} ref=${input.referenceType}:${input.referenceId}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
  }

  private async notifyEmployeeLeaveAction(input: {
    orgId: string;
    employeeUserId: string;
    actorUserId: string;
    referenceType: 'leave_request' | 'attendance_dispute' | 'timesheet_period';
    referenceId: string;
    notificationType: NotificationType;
    title: string;
    body: string;
    emailSubject: string;
    emailSummaryLine: string;
    detailUrlPath: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    const actorName = await this.resolveSubmitterName(
      input.orgId,
      input.actorUserId,
    );
    const detailUrl = joinUrl(this.getPublicAppUrl(), input.detailUrlPath);

    try {
      const profile = (await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.LOOKUP_USER_PROFILE, {
            orgId: input.orgId,
            userId: input.employeeUserId,
          })
          .pipe(catchError(() => of(null))),
      )) as { email?: string | null } | null;

      const pref = await this.notifService.getOrCreatePreferences(
        input.employeeUserId,
      );
      if (pref.inAppEnabled) {
        await this.notifService.create(
          input.employeeUserId,
          input.orgId,
          input.notificationType,
          input.title,
          input.body,
          input.referenceType,
          input.referenceId,
          {
            actorUserId: input.actorUserId,
            actorName,
            detailUrl,
            ...(input.data ?? {}),
          },
        );
      }
      if (pref.emailEnabled && profile?.email?.trim()) {
        await this.emailService.sendEmployeeRequestReviewedEmail(
          profile.email,
          input.emailSubject,
          input.emailSummaryLine,
          detailUrl,
        );
      }
    } catch (err) {
      this.logger.warn(
        `employee_leave_action notify failed user=${input.employeeUserId} org=${input.orgId} ref=${input.referenceType}:${input.referenceId}: ${(err as Error)?.message ?? 'unknown'}`,
      );
    }
  }

  private async notifyEmployeeRequestReviewed(input: {
    orgId: string;
    employeeUserId: string;
    reviewerUserId: string;
    referenceType: 'leave_request' | 'attendance_dispute' | 'timesheet_period';
    referenceId: string;
    notificationType: NotificationType;
    status: 'approved' | 'rejected' | 'reopened';
    title: string;
    body: string;
    emailSubject: string;
    emailSummaryLine: string;
    detailUrlPath: string;
    data?: Record<string, unknown>;
  }): Promise<void> {
    await this.notifyEmployeeLeaveAction({
      orgId: input.orgId,
      employeeUserId: input.employeeUserId,
      actorUserId: input.reviewerUserId,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      notificationType: input.notificationType,
      title: input.title,
      body: input.body,
      emailSubject: input.emailSubject,
      emailSummaryLine: input.emailSummaryLine,
      detailUrlPath: input.detailUrlPath,
      data: {
        status: input.status,
        reviewerUserId: input.reviewerUserId,
        ...(input.data ?? {}),
      },
    });
  }

  // —— EventPattern: user.invited ——
  @EventPattern('user.invited')
  async onUserInvited(
    @Payload()
    payload: {
      email: string;
      orgId: string;
      invitationToken?: string;
      inviteUrl?: string;
      orgName?: string;
      expiryHours?: number;
    },
  ) {
    const inviteUrl =
      payload.inviteUrl ??
      `${joinUrl(this.getPublicAppUrl(), 'invite')}?token=${payload.invitationToken ?? ''}`;
    const orgName = payload.orgName ?? 'Your organization';
    const expiryHours = payload.expiryHours ?? 48;
    await this.emailService.sendInvitationEmail(
      payload.email,
      orgName,
      inviteUrl,
      expiryHours,
    );
  }

  // —— EventPattern: user.deactivated ——
  @EventPattern('user.deactivated')
  async onUserDeactivated(
    @Payload() payload: { userId: string; orgId: string },
  ) {
    let email = '';
    try {
      const res = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId: payload.userId,
            orgId: payload.orgId,
            id: payload.userId,
          })
          .pipe(catchError(() => of(null))),
      );
      const u = res as { email?: string } | null;
      if (u?.email) email = u.email;
    } catch {
      // ignore
    }
    if (email) {
      const orgRes = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_ORG, {
            userId: payload.userId,
            orgId: payload.orgId,
          })
          .pipe(catchError(() => of({ name: 'Organization' }))),
      );
      const orgName = (orgRes as { name?: string })?.name ?? 'Organization';
      await this.emailService.sendDeactivationEmail(email, orgName);
    }
  }

  /**
   * New chat / DM message — comm-svc excludes muted channel members (`is_muted`) from `recipientUserIds`.
   * Preferences: `chatMessages` (channels) vs `dmMessages` (direct).
   */
  @EventPattern('comm.notification.needed')
  async onCommNotificationNeeded(
    @Payload()
    payload: {
      type: string;
      channelId: string;
      channelType?: string;
      channelName?: string;
      senderId: string;
      orgId: string;
      messageId: string;
      recipientUserIds: string[];
      preview?: string;
    },
  ): Promise<void> {
    if (payload.type !== 'message' || !payload.orgId || !payload.channelId) return;
    const ids = payload.recipientUserIds ?? [];
    if (ids.length === 0) return;

    let senderLabel = 'Someone';
    try {
      const u = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId: ids[0],
            orgId: payload.orgId,
            id: payload.senderId,
          })
          .pipe(catchError(() => of(null))),
      );
      const row = u as {
        firstName?: string;
        lastName?: string;
        email?: string;
      } | null;
      const fn = row?.firstName?.trim() ?? '';
      const ln = row?.lastName?.trim() ?? '';
      if (fn || ln) senderLabel = [fn, ln].filter(Boolean).join(' ').trim();
      else if (row?.email) senderLabel = row.email.split('@')[0] ?? senderLabel;
    } catch {
      // ignore
    }

    const isDm = payload.channelType === 'direct';
    const place = isDm
      ? 'Direct message'
      : `#${(payload.channelName ?? 'channel').replace(/^#/, '')}`;

    const title = isDm
      ? `New message from ${senderLabel}`
      : `New message in ${place}`;

    const body =
      (payload.preview && payload.preview.trim()) ||
      (isDm ? `${senderLabel} sent a message` : 'Open the channel to read');

    for (const userId of ids) {
      const pref = await this.notifService.getOrCreatePreferences(userId);
      const allow = isDm ? pref.dmMessages : pref.chatMessages;
      if (!pref.inAppEnabled || !allow) continue;

      await this.notifService.create(
        userId,
        payload.orgId,
        'chat_message',
        title,
        body,
        'message',
        payload.messageId,
        {
          channelId: payload.channelId,
          channelName: payload.channelName ?? null,
        },
      );
    }
  }

  @EventPattern('leave.request_created')
  async onLeaveRequestCreated(
    @Payload()
    payload: {
      leaveRequestId: string;
      userId: string;
      orgId: string;
      type?: string;
      startDate?: string;
      endDate?: string;
      createdAt?: string;
    },
  ): Promise<void> {
    if (!payload.orgId || !payload.leaveRequestId || !payload.userId) return;
    const typeLabel = (payload.type ?? 'leave').replace(/_/g, ' ');
    const range =
      payload.startDate && payload.endDate
        ? `${payload.startDate} – ${payload.endDate}`
        : 'pending dates';
    const employeeName = await this.resolveSubmitterName(
      payload.orgId,
      payload.userId,
    );
    await this.notifyManagersPendingReview({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      referenceType: 'leave_request',
      referenceId: payload.leaveRequestId,
      notificationType: 'leave_request_submitted',
      title: 'New leave request pending review',
      body: `${employeeName} submitted a ${typeLabel} leave (${range})`,
      emailSubject: 'New leave request pending your review',
      emailSummaryLine: `submitted a ${typeLabel} leave request (${range}) that needs your review.`,
      reviewUrlPath: `leave-management?userId=${payload.userId}&requestId=${payload.leaveRequestId}`,
      data: {
        type: payload.type ?? null,
        startDate: payload.startDate ?? null,
        endDate: payload.endDate ?? null,
        submittedAt: payload.createdAt ?? null,
      },
    });
  }

  @EventPattern('leave.request_reviewed')
  async onLeaveRequestReviewed(
    @Payload()
    payload: {
      leaveRequestId: string;
      userId: string;
      orgId: string;
      status?: string;
      reviewedBy?: string;
      type?: string;
      startDate?: string;
      endDate?: string;
      managerNote?: string | null;
      reviewedAt?: string;
    },
  ): Promise<void> {
    if (
      !payload.orgId ||
      !payload.leaveRequestId ||
      !payload.userId ||
      !payload.reviewedBy ||
      (payload.status !== 'approved' && payload.status !== 'rejected')
    ) {
      return;
    }
    const typeLabel = (payload.type ?? 'leave').replace(/_/g, ' ');
    const range =
      payload.startDate && payload.endDate
        ? `${payload.startDate} – ${payload.endDate}`
        : 'your selected dates';
    const reviewerName = await this.resolveSubmitterName(
      payload.orgId,
      payload.reviewedBy,
    );
    const approved = payload.status === 'approved';
    await this.notifyEmployeeRequestReviewed({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      reviewerUserId: payload.reviewedBy,
      referenceType: 'leave_request',
      referenceId: payload.leaveRequestId,
      notificationType: 'leave_request_reviewed',
      status: payload.status,
      title: approved
        ? 'Your leave request was approved'
        : 'Your leave request was rejected',
      body: approved
        ? `${reviewerName} approved your ${typeLabel} leave (${range})`
        : `${reviewerName} rejected your ${typeLabel} leave (${range})`,
      emailSubject: approved
        ? 'Your leave request was approved'
        : 'Your leave request was rejected',
      emailSummaryLine: approved
        ? `${reviewerName} approved your ${typeLabel} leave request (${range}).`
        : `${reviewerName} rejected your ${typeLabel} leave request (${range}).`,
      detailUrlPath: `leave?requestId=${payload.leaveRequestId}`,
      data: {
        type: payload.type ?? null,
        startDate: payload.startDate ?? null,
        endDate: payload.endDate ?? null,
        managerNote: payload.managerNote ?? null,
        reviewedAt: payload.reviewedAt ?? null,
      },
    });
    if (approved) {
      await this.fanOutWebhooks(payload.orgId, WebhookEvent.LEAVE_APPROVED, {
        leaveRequestId: payload.leaveRequestId,
        userId: payload.userId,
        orgId: payload.orgId,
        type: payload.type ?? null,
        startDate: payload.startDate ?? null,
        endDate: payload.endDate ?? null,
        reviewedBy: payload.reviewedBy,
        reviewedAt: payload.reviewedAt ?? null,
      });
    }
  }

  @EventPattern('leave.request_deleted')
  async onLeaveRequestDeleted(
    @Payload()
    payload: {
      leaveRequestId: string;
      userId: string;
      orgId: string;
      deletedBy?: string;
      type?: string;
      startDate?: string;
      endDate?: string;
      reason?: string | null;
      status?: string;
      deletedAt?: string;
    },
  ): Promise<void> {
    if (
      !payload.orgId ||
      !payload.leaveRequestId ||
      !payload.userId ||
      !payload.deletedBy
    ) {
      return;
    }
    const typeLabel = (payload.type ?? 'leave').replace(/_/g, ' ');
    const range =
      payload.startDate && payload.endDate
        ? `${payload.startDate} – ${payload.endDate}`
        : 'your selected dates';
    const deletedByName = await this.resolveSubmitterName(
      payload.orgId,
      payload.deletedBy,
    );
    await this.notifyEmployeeLeaveAction({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      actorUserId: payload.deletedBy,
      referenceType: 'leave_request',
      referenceId: payload.leaveRequestId,
      notificationType: 'leave_request_deleted',
      title: 'Your leave request was deleted',
      body: `${deletedByName} deleted your ${typeLabel} leave request (${range})`,
      emailSubject: 'Your leave request was deleted',
      emailSummaryLine: `${deletedByName} deleted your ${typeLabel} leave request (${range}).`,
      detailUrlPath: 'leave',
      data: {
        type: payload.type ?? null,
        startDate: payload.startDate ?? null,
        endDate: payload.endDate ?? null,
        reason: payload.reason ?? null,
        priorStatus: payload.status ?? null,
        deletedAt: payload.deletedAt ?? null,
      },
    });
  }

  @EventPattern('timesheet.submitted')
  async onTimesheetSubmitted(
    @Payload()
    payload: {
      periodId: string;
      userId: string;
      orgId: string;
      periodStart?: string;
      periodEnd?: string;
      totalSeconds?: number;
    },
  ): Promise<void> {
    if (!payload.orgId || !payload.periodId || !payload.userId) return;
    const employeeName = await this.resolveSubmitterName(
      payload.orgId,
      payload.userId,
    );
    const range =
      payload.periodStart && payload.periodEnd
        ? `${payload.periodStart} – ${payload.periodEnd}`
        : 'this week';
    await this.notifyManagersPendingReview({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      referenceType: 'timesheet_period',
      referenceId: payload.periodId,
      notificationType: 'timesheet_submitted',
      title: 'Timesheet pending review',
      body: `${employeeName} submitted a timesheet (${range})`,
      emailSubject: 'Timesheet pending your review',
      emailSummaryLine: `submitted a timesheet (${range}) that needs your review.`,
      reviewUrlPath: `timesheets/pending?periodId=${payload.periodId}`,
      data: {
        periodStart: payload.periodStart ?? null,
        periodEnd: payload.periodEnd ?? null,
        totalSeconds: payload.totalSeconds ?? null,
      },
    });
  }

  @EventPattern('timesheet.approved')
  async onTimesheetApproved(
    @Payload()
    payload: {
      periodId: string;
      userId: string;
      orgId: string;
      reviewedBy: string;
      managerNote?: string | null;
      periodStart?: string;
      periodEnd?: string;
    },
  ): Promise<void> {
    await this.onTimesheetReviewed({ ...payload, status: 'approved' });
  }

  @EventPattern('timesheet.rejected')
  async onTimesheetRejected(
    @Payload()
    payload: {
      periodId: string;
      userId: string;
      orgId: string;
      reviewedBy: string;
      managerNote?: string | null;
      periodStart?: string;
      periodEnd?: string;
    },
  ): Promise<void> {
    await this.onTimesheetReviewed({ ...payload, status: 'rejected' });
  }

  private async onTimesheetReviewed(payload: {
    periodId: string;
    userId: string;
    orgId: string;
    reviewedBy: string;
    status: 'approved' | 'rejected';
    managerNote?: string | null;
    periodStart?: string;
    periodEnd?: string;
  }): Promise<void> {
    if (
      !payload.orgId ||
      !payload.periodId ||
      !payload.userId ||
      !payload.reviewedBy
    ) {
      return;
    }
    const reviewerName = await this.resolveSubmitterName(
      payload.orgId,
      payload.reviewedBy,
    );
    const range =
      payload.periodStart && payload.periodEnd
        ? `${payload.periodStart} – ${payload.periodEnd}`
        : 'your timesheet';
    const approved = payload.status === 'approved';
    await this.notifyEmployeeRequestReviewed({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      reviewerUserId: payload.reviewedBy,
      referenceType: 'timesheet_period',
      referenceId: payload.periodId,
      notificationType: 'timesheet_reviewed',
      status: payload.status,
      title: approved
        ? 'Your timesheet was approved'
        : 'Your timesheet was rejected',
      body: approved
        ? `${reviewerName} approved your timesheet (${range})`
        : `${reviewerName} rejected your timesheet (${range})`,
      emailSubject: approved
        ? 'Your timesheet was approved'
        : 'Your timesheet was rejected',
      emailSummaryLine: approved
        ? `${reviewerName} approved your timesheet (${range}).`
        : `${reviewerName} rejected your timesheet (${range}).`,
      detailUrlPath: `timesheets?periodId=${payload.periodId}`,
      data: {
        periodStart: payload.periodStart ?? null,
        periodEnd: payload.periodEnd ?? null,
        managerNote: payload.managerNote ?? null,
      },
    });
  }

  @EventPattern('timesheet.reopened')
  async onTimesheetReopened(
    @Payload()
    payload: {
      periodId: string;
      userId: string;
      orgId: string;
      reopenedBy: string;
      reason?: string;
      periodStart?: string;
      periodEnd?: string;
    },
  ): Promise<void> {
    if (
      !payload.orgId ||
      !payload.periodId ||
      !payload.userId ||
      !payload.reopenedBy
    ) {
      return;
    }
    const actorName = await this.resolveSubmitterName(
      payload.orgId,
      payload.reopenedBy,
    );
    await this.notifyEmployeeRequestReviewed({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      reviewerUserId: payload.reopenedBy,
      referenceType: 'timesheet_period',
      referenceId: payload.periodId,
      notificationType: 'timesheet_reopened',
      status: 'reopened',
      title: 'Your timesheet was reopened',
      body: `${actorName} reopened your timesheet for edits`,
      emailSubject: 'Your timesheet was reopened',
      emailSummaryLine: `${actorName} reopened your timesheet for edits.`,
      detailUrlPath: `timesheets?periodId=${payload.periodId}`,
      data: {
        reason: payload.reason ?? null,
        periodStart: payload.periodStart ?? null,
        periodEnd: payload.periodEnd ?? null,
      },
    });
  }

  @EventPattern('timesheet.reminder')
  async onTimesheetReminder(
    @Payload()
    payload: {
      periodId: string;
      userId: string;
      orgId: string;
      periodStart?: string;
      periodEnd?: string;
      dueWeekday?: number;
    },
  ): Promise<void> {
    if (!payload.orgId || !payload.periodId || !payload.userId) return;
    await this.notifService.create(
      payload.userId,
      payload.orgId,
      'timesheet_reminder',
      'Submit your timesheet',
      'Your weekly timesheet is due. Please submit it today.',
      'timesheet_period',
      payload.periodId,
      {
        periodStart: payload.periodStart ?? null,
        periodEnd: payload.periodEnd ?? null,
        dueWeekday: payload.dueWeekday ?? null,
        urlPath: `timesheets?periodId=${payload.periodId}`,
      },
    );
  }

  @EventPattern('attendance.dispute_created')
  async onAttendanceDisputeCreated(
    @Payload()
    payload: {
      disputeId: string;
      userId: string;
      orgId: string;
      category?: string;
      date?: string;
      createdAt?: string;
    },
  ): Promise<void> {
    if (!payload.orgId || !payload.disputeId || !payload.userId) return;
    const categoryLabel = (payload.category ?? 'attendance').replace(/_/g, ' ');
    const disputeDate = payload.date ?? 'the selected date';
    const employeeName = await this.resolveSubmitterName(
      payload.orgId,
      payload.userId,
    );
    await this.notifyManagersPendingReview({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      referenceType: 'attendance_dispute',
      referenceId: payload.disputeId,
      notificationType: 'attendance_dispute_submitted',
      title: 'New attendance dispute pending review',
      body: `${employeeName} submitted a ${categoryLabel} dispute for ${disputeDate}`,
      emailSubject: 'New attendance dispute pending your review',
      emailSummaryLine: `submitted an attendance dispute (${categoryLabel}) for ${disputeDate} that needs your review.`,
      reviewUrlPath: `disputes?status=pending&userId=${payload.userId}&disputeId=${payload.disputeId}`,
      data: {
        category: payload.category ?? null,
        date: payload.date ?? null,
        submittedAt: payload.createdAt ?? null,
      },
    });
  }

  @EventPattern('attendance.dispute_reviewed')
  async onAttendanceDisputeReviewed(
    @Payload()
    payload: {
      disputeId: string;
      userId: string;
      orgId: string;
      status?: string;
      reviewedBy?: string;
      category?: string;
      date?: string;
      managerNote?: string | null;
      reviewedAt?: string;
    },
  ): Promise<void> {
    if (
      !payload.orgId ||
      !payload.disputeId ||
      !payload.userId ||
      !payload.reviewedBy ||
      (payload.status !== 'approved' && payload.status !== 'rejected')
    ) {
      return;
    }
    const categoryLabel = (payload.category ?? 'attendance').replace(/_/g, ' ');
    const disputeDate = payload.date ?? 'the selected date';
    const reviewerName = await this.resolveSubmitterName(
      payload.orgId,
      payload.reviewedBy,
    );
    const approved = payload.status === 'approved';
    await this.notifyEmployeeRequestReviewed({
      orgId: payload.orgId,
      employeeUserId: payload.userId,
      reviewerUserId: payload.reviewedBy,
      referenceType: 'attendance_dispute',
      referenceId: payload.disputeId,
      notificationType: 'attendance_dispute_reviewed',
      status: payload.status,
      title: approved
        ? 'Your dispute was approved'
        : 'Your dispute was rejected',
      body: approved
        ? `${reviewerName} approved your ${categoryLabel} dispute for ${disputeDate}`
        : `${reviewerName} rejected your ${categoryLabel} dispute for ${disputeDate}`,
      emailSubject: approved
        ? 'Your attendance dispute was approved'
        : 'Your attendance dispute was rejected',
      emailSummaryLine: approved
        ? `${reviewerName} approved your attendance dispute (${categoryLabel}) for ${disputeDate}.`
        : `${reviewerName} rejected your attendance dispute (${categoryLabel}) for ${disputeDate}.`,
      detailUrlPath: `disputes?disputeId=${payload.disputeId}`,
      data: {
        category: payload.category ?? null,
        date: payload.date ?? null,
        managerNote: payload.managerNote ?? null,
        reviewedAt: payload.reviewedAt ?? null,
      },
    });
  }

  // —— EventPattern: task.created ——
  @EventPattern('task.created')
  async onTaskCreated(
    @Payload()
    payload: {
      taskId: string;
      projectId: string;
      assigneeId?: string | null;
      createdBy: string;
      orgId?: string;
    },
  ) {
    if (payload.assigneeId && payload.orgId) {
      const pref = await this.notifService.getOrCreatePreferences(
        payload.assigneeId,
      );
      if (pref.inAppEnabled && pref.taskAssigned) {
        await this.notifService.create(
          payload.assigneeId,
          payload.orgId,
          'task_assigned',
          'New task assigned',
          null,
          'task',
          payload.taskId,
        );
      }
      if (pref.emailEnabled && pref.taskAssigned) {
        const userRes = await firstValueFrom(
          this.userClient
            .send(NATS_PATTERNS.USER.GET_USER, {
              userId: payload.createdBy,
              orgId: payload.orgId,
              id: payload.assigneeId,
            })
            .pipe(catchError(() => of(null))),
        );
        const u = userRes as {
          email?: string;
          firstName?: string;
          lastName?: string;
        } | null;
        if (u?.email) {
          const creatorRes = await firstValueFrom(
            this.userClient
              .send(NATS_PATTERNS.USER.GET_USER, {
                userId: payload.createdBy,
                orgId: payload.orgId,
                id: payload.createdBy,
              })
              .pipe(catchError(() => of(null))),
          );
          const creator = creatorRes as {
            firstName?: string;
            lastName?: string;
          } | null;
          const assignerName = creator
            ? [creator.firstName, creator.lastName].filter(Boolean).join(' ') ||
              'Someone'
            : 'Someone';
          const taskDetails = await this.buildTaskEmailContext(
            payload.taskId,
            payload.orgId,
            payload.createdBy,
            payload.projectId,
          );
          await this.emailService.sendTaskAssignedEmail(
            u.email,
            taskDetails.taskTitle,
            taskDetails.projectName,
            assignerName,
            joinUrl(this.getPublicAppUrl(), `tasks/${payload.taskId}`),
            taskDetails.details,
          );
        }
      }
    }
    if (payload.orgId) {
      await this.fanOutWebhooks(payload.orgId, WebhookEvent.TASK_CREATED, payload);
    }
  }

  // —— EventPattern: task.assigned (assignee set via update) ——
  @EventPattern('task.assigned')
  async onTaskAssigned(
    @Payload()
    payload: {
      taskId: string;
      assigneeId: string | null;
      orgId?: string;
      projectId?: string;
      assignedBy?: string;
    },
  ) {
    if (!payload.assigneeId || !payload.orgId) return;
    const pref = await this.notifService.getOrCreatePreferences(
      payload.assigneeId,
    );
    if (pref.inAppEnabled && pref.taskAssigned) {
      await this.notifService.create(
        payload.assigneeId,
        payload.orgId,
        'task_assigned',
        'Task assigned to you',
        null,
        'task',
        payload.taskId,
      );
    }
    if (pref.emailEnabled && pref.taskAssigned) {
      const userRes = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId: payload.assignedBy,
            orgId: payload.orgId,
            id: payload.assigneeId,
          })
          .pipe(catchError(() => of(null))),
      );
      const u = userRes as {
        email?: string;
        firstName?: string;
        lastName?: string;
      } | null;
      if (u?.email && payload.assignedBy) {
        const assignerRes = await firstValueFrom(
          this.userClient
            .send(NATS_PATTERNS.USER.GET_USER, {
              userId: payload.assignedBy,
              orgId: payload.orgId,
              id: payload.assignedBy,
            })
            .pipe(catchError(() => of(null))),
        );
        const assigner = assignerRes as {
          firstName?: string;
          lastName?: string;
        } | null;
        const assignerName = assigner
          ? [assigner.firstName, assigner.lastName].filter(Boolean).join(' ') ||
            'Someone'
          : 'Someone';
        const taskDetails = await this.buildTaskEmailContext(
          payload.taskId,
          payload.orgId,
          payload.assignedBy,
          payload.projectId,
        );
        await this.emailService.sendTaskAssignedEmail(
          u.email,
          taskDetails.taskTitle,
          taskDetails.projectName,
          assignerName,
          joinUrl(this.getPublicAppUrl(), `tasks/${payload.taskId}`),
          taskDetails.details,
        );
      }
    }
    await this.fanOutWebhooks(payload.orgId, WebhookEvent.TASK_UPDATED, {
      ...payload,
      event: 'task_assigned',
    });
  }

  private async buildTaskEmailContext(
    taskId: string,
    orgId: string,
    actorUserId: string,
    projectId?: string,
  ): Promise<{
    taskTitle: string;
    projectName: string;
    details: {
      taskId: string;
      taskStatus?: string;
      taskPriority?: string;
      dueDate?: string | null;
      description?: string | null;
    };
  }> {
    const [taskRes, projectRes] = await Promise.all([
      firstValueFrom(
        this.taskClient
          .send(NATS_PATTERNS.TASK.GET_BY_ID, {
            userId: actorUserId,
            orgId,
            id: taskId,
            authRole: 'manager',
          })
          .pipe(catchError(() => of(null))),
      ),
      projectId
        ? firstValueFrom(
            this.projectClient
              .send(NATS_PATTERNS.PROJECT.GET_BY_ID, {
                userId: actorUserId,
                orgId,
                id: projectId,
                authRole: 'manager',
              })
              .pipe(catchError(() => of(null))),
          )
        : Promise.resolve(null),
    ]);

    const task = taskRes as
      | {
          id?: string;
          title?: string;
          description?: string | null;
          status?: string;
          priority?: string;
          dueDate?: string | null;
          projectId?: string;
        }
      | null;
    const project = projectRes as { name?: string } | null;

    return {
      taskTitle: task?.title?.trim() || 'Task assigned to you',
      projectName: project?.name?.trim() || 'Project',
      details: {
        taskId,
        taskStatus: task?.status,
        taskPriority: task?.priority,
        dueDate: task?.dueDate ?? null,
        description: task?.description ?? null,
      },
    };
  }

  @EventPattern('task.completed')
  async onTaskCompleted(
    @Payload()
    payload: {
      taskId: string;
      userId: string;
      projectId: string;
      orgId?: string;
    },
  ) {
    if (payload.orgId) {
      const webhooks = await this.webhookService.listByOrg(payload.orgId);
      for (const w of webhooks) {
        if (w.events?.includes('task_completed')) {
          await this.webhookService.deliverWebhook(
            w.id,
            'task_completed',
            payload,
          );
        }
      }
    }
  }

  @EventPattern('task.updated')
  async onTaskUpdated(
    @Payload()
    payload: {
      taskId: string;
      orgId?: string;
      [k: string]: unknown;
    },
  ) {
    if (payload.orgId) {
      await this.fanOutWebhooks(payload.orgId, WebhookEvent.TASK_UPDATED, payload);
    }
  }

  @EventPattern('employee.checked_out')
  async onEmployeeCheckedOut(
    @Payload()
    payload: {
      orgId?: string;
      userId?: string;
      sessionId?: string;
      checkedOutAt?: string;
      [k: string]: unknown;
    },
  ) {
    if (!payload.orgId) return;
    await this.fanOutWebhooks(
      payload.orgId,
      WebhookEvent.SESSION_CHECKED_OUT,
      payload as Record<string, unknown>,
    );
  }

  @EventPattern('meeting.ended')
  async onMeetingEnded(
    @Payload()
    payload: {
      orgId?: string;
      meetingId?: string;
      title?: string;
      hostUserId?: string;
      endedAt?: string;
      startsAt?: string;
      [k: string]: unknown;
    },
  ) {
    if (!payload.orgId) return;
    await this.fanOutWebhooks(
      payload.orgId,
      WebhookEvent.MEETING_ENDED,
      payload as Record<string, unknown>,
    );
  }

  @EventPattern('meeting.notes_exported')
  async onMeetingNotesExported(
    @Payload()
    payload: {
      meetingId?: string;
      orgId?: string;
      title?: string;
      recipients?: string[];
      fileName?: string;
      mimeType?: string;
      contentBase64?: string;
    },
  ) {
    if (
      !payload.recipients?.length ||
      !payload.contentBase64 ||
      !payload.fileName ||
      !payload.title
    ) {
      return;
    }
    for (const to of payload.recipients) {
      try {
        await this.emailService.sendMeetingNotesEmail(to, {
          title: payload.title,
          fileName: payload.fileName,
          mimeType: payload.mimeType ?? 'text/markdown',
          contentBase64: payload.contentBase64,
        });
      } catch {
        /* continue sending to remaining recipients */
      }
    }
  }

  @EventPattern('task.comment_added')
  async onTaskCommentAdded(
    @Payload()
    payload: {
      taskId: string;
      commentId: string;
      userId: string;
      assigneeId?: string;
      orgId?: string;
      projectId?: string;
    },
  ) {
    const targetIds = [payload.assigneeId].filter(Boolean) as string[];
    const uniq = [...new Set(targetIds)].filter((id) => id !== payload.userId);
    if (payload.orgId) {
      for (const uid of uniq) {
        await this.notifService.create(
          uid,
          payload.orgId,
          'task_comment',
          'New comment on task',
          null,
          'task',
          payload.taskId,
        );
      }
    }
  }

  @EventPattern('automation.notify')
  async onAutomationNotify(
    @Payload()
    payload: {
      orgId: string;
      projectId?: string;
      issueId?: string;
      sprintId?: string;
      audience?: string;
      title?: string;
      ruleName?: string;
      targetUserIds?: string[];
    },
  ) {
    if (!payload?.orgId) return;
    const targets = [...new Set((payload.targetUserIds ?? []).filter(Boolean))];
    if (!targets.length) return;
    const title =
      payload.title?.trim() ||
      payload.ruleName?.trim() ||
      'Automation notification';
    for (const uid of targets) {
      await this.notifService.create(
        uid,
        payload.orgId,
        'automation',
        title,
        payload.ruleName ? `Rule: ${payload.ruleName}` : null,
        payload.issueId ? 'task' : 'project',
        payload.issueId ?? payload.projectId ?? null,
      );
    }
  }

  @EventPattern('task.mentioned')
  async onTaskMentioned(
    @Payload()
    payload: {
      taskId: string;
      commentId?: string;
      userId: string;
      mentionedUserId: string;
      orgId: string;
      projectId?: string;
    },
  ) {
    if (!payload?.orgId || !payload.mentionedUserId) return;
    if (payload.mentionedUserId === payload.userId) return;
    await this.notifService.create(
      payload.mentionedUserId,
      payload.orgId,
      'task_comment',
      'You were mentioned on a task',
      null,
      'task',
      payload.taskId,
    );
  }

  @EventPattern('task.watcher_notified')
  async onTaskWatcherNotified(
    @Payload()
    payload: {
      taskId: string;
      watcherUserId: string;
      userId: string;
      orgId: string;
      reason?: string;
    },
  ) {
    if (!payload?.orgId || !payload.watcherUserId) return;
    if (payload.watcherUserId === payload.userId) return;
    await this.notifService.create(
      payload.watcherUserId,
      payload.orgId,
      'task_comment',
      payload.reason === 'comment'
        ? 'Watched task has a new comment'
        : 'Watched task updated',
      null,
      'task',
      payload.taskId,
    );
  }

  @EventPattern('kpi.alert_triggered')
  async onKpiAlert(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      organizationId?: string;
      metricName: string;
      value?: number | string;
      metricValue?: number | string;
      threshold?: number | string;
      severity: string;
      email?: string;
    },
  ) {
    const orgId = payload.orgId ?? payload.organizationId ?? '';
    const value = payload.value ?? payload.metricValue ?? 'n/a';
    const pref = await this.notifService.getOrCreatePreferences(payload.userId);
    if (pref.inAppEnabled && pref.kpiBreach) {
      await this.notifService.create(
        payload.userId,
        orgId,
        'kpi_alert',
        `KPI Alert: ${payload.metricName}`,
        `Value: ${value}, Threshold: ${payload.threshold ?? 'n/a'}`,
        'kpi',
        null,
      );
    }
    let email = payload.email ?? '';
    if (!email && orgId) {
      const userRes = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId: payload.userId,
            orgId,
            id: payload.userId,
          })
          .pipe(catchError(() => of(null))),
      );
      email = (userRes as { email?: string } | null)?.email ?? '';
    }
    if (pref.emailEnabled && pref.kpiBreach && email) {
      await this.emailService.sendKpiAlertEmail(
        email,
        payload.metricName,
        String(value),
        String(payload.threshold ?? 'n/a'),
        payload.severity ?? 'warning',
      );
    }
    const webhooks = await this.webhookService.listByOrg(orgId);
    for (const w of webhooks) {
      if (w.events?.includes('kpi_breach')) {
        await this.webhookService.deliverWebhook(w.id, 'kpi_breach', {
          ...payload,
          orgId,
          value,
        });
      }
    }
  }

  @EventPattern('report.daily_summary_ready')
  async onDailySummaryReady(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      reportDate: string;
      productivityScore?: string | number | null;
      attendanceStatus?: string;
      attendanceExempt?: boolean;
      tasksCompleted?: number;
      tasksOverdue?: number;
      totalWorkSecs?: number;
      activeSecs?: number;
      idleSecs?: number;
      focusSecs?: number;
      netOvertimeSecs?: number;
      scoreConfidence?: string | null;
      requiresHumanReview?: boolean;
      topApp?: string | null;
      productiveAppPct?: string | null;
    },
  ) {
    const pref = await this.notifService.getOrCreatePreferences(payload.userId);
    const userRes = await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.GET_USER, {
          userId: payload.userId,
          orgId: payload.orgId,
          id: payload.userId,
        })
        .pipe(catchError(() => of(null))),
    );
    const user = userRes as
      | { email?: string; firstName?: string; lastName?: string }
      | null;
    const tasksCompleted = payload.tasksCompleted ?? 0;
    const tasksOverdue = payload.tasksOverdue ?? 0;
    const status = String(payload.attendanceStatus ?? 'present').toLowerCase();
    if (pref.inAppEnabled && pref.dailySummary) {
      try {
        await this.notifService.create(
          payload.userId,
          payload.orgId,
          'report_ready',
          'Daily summary ready',
          `Attendance: ${status}, tasks completed: ${tasksCompleted}`,
          'daily_summary',
          null,
          { reportDate: payload.reportDate },
        );
      } catch (err) {
        this.logger.warn(
          `daily_summary in-app notification failed user=${payload.userId} date=${payload.reportDate}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
    if (pref.emailEnabled && pref.dailySummary && user?.email) {
      try {
        const ctx = this.buildEmployeeDigestContext(
          payload,
          user.firstName ?? null,
        );
        await this.emailService.sendDailySummaryEmail(user.email, ctx);
      } catch (err) {
        this.logger.warn(
          `daily_summary email failed user=${payload.userId} date=${payload.reportDate}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
  }

  /**
   * Per-org manager + admin digest. Cron emits this once per org per day after
   * the daily report rows are generated. Recipients are managers / org_admins /
   * super_admins with `dailySummary` email preference enabled. Each gets the
   * branded HTML digest plus the same PDF that the manual export produces.
   */
  @EventPattern('report.org_daily_digest_ready')
  async onOrgDailyDigestReady(
    @Payload()
    payload: {
      orgId: string;
      reportDate: string;
      bundleSummary?: {
        attendanceSummary?: {
          present?: number;
          late?: number;
          absent?: number;
          leave?: number;
          holiday?: number;
          offDay?: number;
          totalDays?: number;
          expectedWorkdays?: number;
          workdayComplianceAvgPct?: number | null;
        };
        productivitySummary?: {
          avgScorePct?: number | null;
          lowConfidenceRatePct?: number | null;
        };
      };
      scope?: { mode?: string };
      rows?: {
        userId: string;
        displayName?: string;
        attendanceStatus?: string | null;
        productivityScoreValue?: number | null;
        productivityScoreLabel?: string | null;
        attendanceExempt?: boolean;
        activeHours?: string;
        tasksCompleted?: number | null;
        topApp?: string | null;
      }[];
      userSummaries?: { tasksCompletedSum?: number }[];
      topApps?: { name: string; users: number; hours: number }[];
      /** Pre-signed URL where the PDF is hosted in S3/MinIO. Preferred. */
      pdfUrl?: string | null;
      /** S3 key of the PDF (audit/diagnostic only). */
      pdfKey?: string | null;
      /** Render size in bytes (audit/diagnostic only). */
      pdfSize?: number | null;
      /** Legacy: PDF inlined as base64. Kept for backward compatibility. */
      pdfBase64?: string | null;
    },
  ) {
    this.logger.log(
      `org_daily_digest received org=${payload.orgId} date=${payload.reportDate} rows=${payload.rows?.length ?? 0} pdfUrl=${payload.pdfUrl ? 'set' : 'unset'} pdfBase64=${payload.pdfBase64 ? 'set' : 'unset'}`,
    );
    const recipientsRes = (await firstValueFrom(
      this.userClient
        .send(NATS_PATTERNS.USER.LIST_ORG_MANAGERS, { orgId: payload.orgId })
        .pipe(
          catchError(() =>
            of({ recipients: [] as { id: string; email: string }[] }),
          ),
        ),
    )) as {
      recipients?: {
        id: string;
        email: string;
        firstName: string | null;
        lastName: string | null;
        role: string;
      }[];
    };
    const recipients = recipientsRes?.recipients ?? [];
    if (recipients.length === 0) {
      this.logger.warn(
        `org_daily_digest skipped (no recipients) org=${payload.orgId} date=${payload.reportDate}`,
      );
      return;
    }

    let orgName = 'Your organization';
    try {
      const orgRes = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_ORG, {
            userId: recipients[0].id,
            orgId: payload.orgId,
          })
          .pipe(catchError(() => of({ name: orgName }))),
      );
      orgName = (orgRes as { name?: string })?.name ?? orgName;
    } catch {
      // ignore
    }

    const ctx = this.buildManagerDigestContext(payload, orgName);
    if (ctx.activeUsers === 0) {
      this.logger.warn(
        `org_daily_digest skipped (activeUsers=0) org=${payload.orgId} date=${payload.reportDate}`,
      );
      return;
    }

    const attachments = await this.buildDigestAttachments(payload);
    let sent = 0;
    let skippedPrefs = 0;
    let failed = 0;

    for (const r of recipients) {
      try {
        const pref = await this.notifService.getOrCreatePreferences(r.id);
        if (!pref.emailEnabled || !pref.dailySummary) {
          skippedPrefs += 1;
          continue;
        }
        if (pref.inAppEnabled && pref.dailySummary) {
          try {
            await this.notifService.create(
              r.id,
              payload.orgId,
              'report_ready',
              'Daily team digest ready',
              `Productivity avg ${ctx.productivityAvg}, ${ctx.totalTasks} tasks done`,
              'daily_summary',
              null,
              { reportDate: payload.reportDate },
            );
          } catch (err) {
            this.logger.warn(
              `org_daily_digest in-app notification failed recipient=${r.id} date=${payload.reportDate}: ${(err as Error)?.message ?? 'unknown'}`,
            );
          }
        }
        await this.emailService.sendManagerDailyDigestEmail(
          r.email,
          ctx,
          attachments,
        );
        sent += 1;
      } catch (err) {
        failed += 1;
        this.logger.warn(
          `org_daily_digest skip recipient=${r.id} email=${r.email} date=${payload.reportDate}: ${(err as Error)?.message ?? 'unknown'}`,
        );
      }
    }
    this.logger.log(
      `org_daily_digest done org=${payload.orgId} date=${payload.reportDate} sent=${sent} skipped_prefs=${skippedPrefs} failed=${failed} total_recipients=${recipients.length}`,
    );
  }

  /** Compose the rich employee digest context used by the branded template. */
  private buildEmployeeDigestContext(
    payload: {
      reportDate: string;
      productivityScore?: string | number | null;
      attendanceStatus?: string;
      attendanceExempt?: boolean;
      tasksCompleted?: number;
      tasksOverdue?: number;
      activeSecs?: number;
      idleSecs?: number;
      netOvertimeSecs?: number;
      scoreConfidence?: string | null;
      topApp?: string | null;
    },
    firstName: string | null,
  ): EmployeeDailyDigestContext {
    const status = String(payload.attendanceStatus ?? 'present').toLowerCase();
    const exempt =
      payload.attendanceExempt ??
      ['leave', 'holiday', 'off_day'].includes(status);
    const activeHours = (Number(payload.activeSecs ?? 0) / 3600).toFixed(2);
    const idleHours = (Number(payload.idleSecs ?? 0) / 3600).toFixed(2);
    const otSecs = Number(payload.netOvertimeSecs ?? 0);
    const overtimeHours =
      otSecs >= 60 ? (otSecs / 3600).toFixed(2) : null;
    const score =
      payload.productivityScore == null || payload.productivityScore === ''
        ? null
        : Number(payload.productivityScore);
    const productivityValue =
      exempt || status === 'absent' || score == null || !Number.isFinite(score)
        ? 'N/A'
        : `${(Math.round(score * 100) / 100).toFixed(1)}%`;
    const productivitySubtitle = exempt
      ? 'exempt day - not measured'
      : status === 'absent'
        ? 'no telemetry'
        : payload.scoreConfidence === 'high'
          ? 'high confidence'
          : payload.scoreConfidence === 'medium'
            ? 'medium confidence'
            : payload.scoreConfidence === 'low'
              ? 'low confidence - flagged for review'
              : 'no telemetry';
    const greeting = exempt
      ? 'Today was an exempt day, so productivity is not scored. Here is what we logged.'
      : `Here is a quick recap of ${payload.reportDate}.`;
    return {
      brandName: 'Taskio',
      reportDate: payload.reportDate,
      firstName: (firstName ?? '').trim() || 'there',
      greeting,
      attendanceStatus: status,
      productivityValue,
      productivitySubtitle,
      activeHours,
      idleHours,
      overtimeHours,
      tasksCompleted: payload.tasksCompleted ?? 0,
      tasksOverdue: payload.tasksOverdue ?? 0,
      topApps: payload.topApp
        ? [{ name: payload.topApp, minutes: Math.round(Number(payload.activeSecs ?? 0) / 60) }]
        : [],
      confidenceNote: fairnessConfidenceNote(payload.scoreConfidence, exempt),
      portalUrl: this.appUrl('my-reports'),
      prefsUrl: this.appUrl('settings/notifications'),
      ...employeeStatusVisuals(status),
    };
  }

  /**
   * Build the email attachment list for the manager digest.
   *
   * Preferred path: download the PDF from `pdfUrl` (S3/MinIO pre-signed URL)
   * just-in-time. Keeps NATS payloads small.
   *
   * Legacy fallback: if `pdfBase64` is present (older event still in flight),
   * use it directly. Returns `undefined` when no attachment is available so
   * the email still goes out, just without the PDF.
   */
  private async buildDigestAttachments(payload: {
    orgId: string;
    reportDate: string;
    pdfUrl?: string | null;
    pdfBase64?: string | null;
  }): Promise<
    | {
        filename: string;
        content: string | Buffer;
        contentType: string;
        encoding?: 'base64';
      }[]
    | undefined
  > {
    const filename = `team-report-${payload.reportDate}.pdf`;
    if (payload.pdfUrl) {
      try {
        const res = await fetch(payload.pdfUrl);
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        const buf = Buffer.from(await res.arrayBuffer());
        return [
          {
            filename,
            content: buf,
            contentType: 'application/pdf',
          },
        ];
      } catch (err) {
        this.logger.warn(
          `org_daily_digest pdf fetch failed org=${payload.orgId} date=${payload.reportDate}: ${(err as Error)?.message ?? 'unknown'}`,
        );
        return undefined;
      }
    }
    if (payload.pdfBase64) {
      return [
        {
          filename,
          content: payload.pdfBase64,
          contentType: 'application/pdf',
          encoding: 'base64' as const,
        },
      ];
    }
    return undefined;
  }

  /** Compose the manager digest context (KPIs, top apps, employee table). */
  private buildManagerDigestContext(
    payload: {
      orgId: string;
      reportDate: string;
      bundleSummary?: {
        attendanceSummary?: {
          present?: number;
          late?: number;
          absent?: number;
          leave?: number;
          holiday?: number;
          offDay?: number;
          totalDays?: number;
          expectedWorkdays?: number;
          workdayComplianceAvgPct?: number | null;
        };
        productivitySummary?: {
          avgScorePct?: number | null;
          lowConfidenceRatePct?: number | null;
        };
      };
      scope?: { mode?: string };
      rows?: {
        userId: string;
        displayName?: string;
        attendanceStatus?: string | null;
        productivityScoreValue?: number | null;
        productivityScoreLabel?: string | null;
        attendanceExempt?: boolean;
        activeHours?: string;
        tasksCompleted?: number | null;
        topApp?: string | null;
      }[];
      userSummaries?: { tasksCompletedSum?: number }[];
      topApps?: { name: string; users: number; hours: number }[];
    },
    orgName: string,
  ): ManagerDailyDigestContext {
    const rows = payload.rows ?? [];
    const att = payload.bundleSummary?.attendanceSummary ?? {};
    const prod = payload.bundleSummary?.productivitySummary ?? {};
    const summaries = payload.userSummaries ?? [];
    const totalTasks = summaries.reduce(
      (s, u) => s + (Number(u.tasksCompletedSum ?? 0) || 0),
      0,
    );
    const wdCompliance =
      typeof att.workdayComplianceAvgPct === 'number' && att.expectedWorkdays
        ? `${Math.round(att.workdayComplianceAvgPct)}%`
        : 'N/A';
    const productivityAvg =
      typeof prod.avgScorePct === 'number' && Number.isFinite(prod.avgScorePct)
        ? `${(Math.round(prod.avgScorePct * 10) / 10).toFixed(1)}%`
        : '-';
    const lowConfidencePct =
      typeof prod.lowConfidenceRatePct === 'number' &&
      Number.isFinite(prod.lowConfidenceRatePct)
        ? `${Math.round(prod.lowConfidenceRatePct)}%`
        : '-';

    const sortedRows = [...rows].sort((a, b) => {
      const av = a.productivityScoreValue ?? -1;
      const bv = b.productivityScoreValue ?? -1;
      return bv - av;
    });
    const SHOW = 12;
    const visibleRows = sortedRows.slice(0, SHOW);
    const employees: ManagerDigestEmployeeRow[] = visibleRows.map((r, i) => {
      const status = String(r.attendanceStatus ?? '').toLowerCase();
      const visuals = employeeStatusVisuals(status);
      const prodVal = r.productivityScoreValue;
      let prodColor = '#22243a';
      if (typeof prodVal === 'number') {
        prodColor = prodVal >= 75 ? '#176c2c' : prodVal >= 50 ? '#7a5800' : '#7a1414';
      } else {
        prodColor = '#7a809b';
      }
      return {
        userId: r.userId,
        displayName: r.displayName ?? r.userId,
        attendanceStatus: status,
        statusLabel: visuals.statusLabel,
        statusColor:
          status === 'absent'
            ? '#d4373a'
            : status === 'late'
              ? '#a37b00'
              : status === 'present'
                ? '#176c2c'
                : '#5a627a',
        productivity: r.productivityScoreLabel ?? 'N/A',
        productivityValue: typeof prodVal === 'number' ? prodVal : null,
        prodColor,
        activeHours: r.activeHours ?? '0.00',
        tasksCompleted: Number(r.tasksCompleted ?? 0) || 0,
        topApp: r.topApp ?? '-',
        rowBg: i % 2 === 1 ? '#f7f8fc' : '#ffffff',
      } as unknown as ManagerDigestEmployeeRow;
    });

    return {
      brandName: 'Taskio',
      orgName,
      scopeLabel:
        payload.scope?.mode === 'team'
          ? 'Team scope'
          : payload.scope?.mode === 'employee'
            ? 'Single employee'
            : 'Whole organization',
      reportDate: payload.reportDate,
      workdayCompliance: wdCompliance,
      expectedWorkdays: Number(att.expectedWorkdays ?? 0) || 0,
      totalDays: Number(att.totalDays ?? 0) || 0,
      productivityAvg,
      totalTasks,
      activeUsers: rows.length,
      lowConfidencePct,
      attendance: {
        present: Number(att.present ?? 0) || 0,
        late: Number(att.late ?? 0) || 0,
        absent: Number(att.absent ?? 0) || 0,
        leave: Number(att.leave ?? 0) || 0,
        holiday: Number(att.holiday ?? 0) || 0,
        offDay: Number(att.offDay ?? 0) || 0,
      },
      topApps: (payload.topApps ?? []).map((a) => ({
        name: a.name,
        users: Number(a.users ?? 0) || 0,
        hours:
          a.hours == null || !Number.isFinite(Number(a.hours))
            ? '0.00'
            : Number(a.hours).toFixed(2),
      })),
      employees,
      employeeRowsShown: employees.length,
      hasMoreEmployees: rows.length > employees.length,
      moreEmployees: Math.max(0, rows.length - employees.length),
      portalUrl: this.appUrl('admin/reports-export'),
      prefsUrl: this.appUrl('settings/notifications'),
    };
  }

  private appUrl(path: string): string {
    return joinUrl(this.getPublicAppUrl(), path);
  }

  @EventPattern('report.export_ready')
  async onReportExportReady(
    @Payload() payload: { userId: string; orgId?: string; exportId: string },
  ) {
    const orgId = payload.orgId ?? '';
    const pref = await this.notifService.getOrCreatePreferences(payload.userId);
    if (pref.inAppEnabled && pref.reportReady) {
      await this.notifService.create(
        payload.userId,
        orgId,
        'report_ready',
        'Report export ready',
        `Export ${payload.exportId} is ready to download.`,
        'report_export',
        payload.exportId,
      );
    }
    if (orgId) {
      const webhooks = await this.webhookService.listByOrg(orgId);
      for (const w of webhooks) {
        if (w.events?.includes('report_ready')) {
          await this.webhookService.deliverWebhook(
            w.id,
            'report_ready',
            payload,
          );
        }
      }
    }
  }

  @EventPattern('task.overdue')
  async onTaskOverdue(
    @Payload()
    payload: {
      taskId: string;
      assigneeId?: string;
      userId?: string;
      managerId?: string;
      orgId?: string;
      organizationId?: string;
    },
  ) {
    const assigneeId = payload.assigneeId ?? payload.userId;
    const orgId = payload.orgId ?? payload.organizationId;
    if (!assigneeId || !orgId) return;
    const pref = await this.notifService.getOrCreatePreferences(assigneeId);
    if (pref.inAppEnabled && pref.taskOverdue) {
      await this.notifService.create(
        assigneeId,
        orgId,
        'task_overdue',
        'Task overdue',
        null,
        'task',
        payload.taskId,
      );
    }
    if (payload.managerId) {
      const managerPref = await this.notifService.getOrCreatePreferences(
        payload.managerId,
      );
      if (managerPref.inAppEnabled && managerPref.taskOverdue) {
        await this.notifService.create(
          payload.managerId,
          orgId,
          'task_overdue',
          'Task overdue (team)',
          null,
          'task',
          payload.taskId,
        );
      }
    }
  }

  @EventPattern('notion.todo_reminder_due')
  async onNotionTodoReminder(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      pageId: string;
      blockId: string;
      pageTitle: string;
      taskText: string;
      reminderAt?: string | null;
      dueAt?: string | null;
    },
  ) {
    const pref = await this.notifService.getOrCreatePreferences(payload.userId);
    if (pref.inAppEnabled) {
      await this.notifService.create(
        payload.userId,
        payload.orgId,
        'notion_todo_reminder',
        `Reminder: ${payload.taskText}`,
        payload.pageTitle,
        'notion_page',
        payload.pageId,
        {
          blockId: payload.blockId,
          reminderAt: payload.reminderAt ?? null,
          dueAt: payload.dueAt ?? null,
        },
      );
    }
    if (pref.emailEnabled) {
      const userRes = await firstValueFrom(
        this.userClient
          .send(NATS_PATTERNS.USER.GET_USER, {
            userId: payload.userId,
            orgId: payload.orgId,
            id: payload.userId,
          })
          .pipe(catchError(() => of(null))),
      );
      const u = userRes as { email?: string } | null;
      if (u?.email) {
        await this.emailService.sendNotionTodoReminderEmail(
          u.email,
          payload.taskText,
          payload.pageTitle,
          joinUrl(this.getPublicAppUrl(), `notion/pages/${payload.pageId}`),
          payload.reminderAt ?? null,
          payload.dueAt ?? null,
        );
      }
    }
  }

  @EventPattern('notion.collaborator_invited')
  async onNotionCollaboratorInvited(
    @Payload()
    payload: {
      pageId: string;
      pageTitle: string;
      orgId: string;
      inviterUserId: string;
      collaboratorUserId: string;
      permission: string;
    },
  ) {
    const pref = await this.notifService.getOrCreatePreferences(
      payload.collaboratorUserId,
    );
    if (pref.inAppEnabled) {
      await this.notifService.create(
        payload.collaboratorUserId,
        payload.orgId,
        'notion_collaborator_invited',
        'Page shared with you',
        payload.pageTitle,
        'notion_page',
        payload.pageId,
        { permission: payload.permission },
      );
    }
    if (pref.emailEnabled) {
      const [inviterRes, collabRes] = await Promise.all([
        firstValueFrom(
          this.userClient
            .send(NATS_PATTERNS.USER.GET_USER, {
              userId: payload.inviterUserId,
              orgId: payload.orgId,
              id: payload.inviterUserId,
            })
            .pipe(catchError(() => of(null))),
        ),
        firstValueFrom(
          this.userClient
            .send(NATS_PATTERNS.USER.GET_USER, {
              userId: payload.collaboratorUserId,
              orgId: payload.orgId,
              id: payload.collaboratorUserId,
            })
            .pipe(catchError(() => of(null))),
        ),
      ]);
      const inviter = inviterRes as {
        firstName?: string;
        lastName?: string;
      } | null;
      const collab = collabRes as { email?: string } | null;
      const inviterName = inviter
        ? [inviter.firstName, inviter.lastName].filter(Boolean).join(' ') ||
          'A teammate'
        : 'A teammate';
      if (collab?.email) {
        await this.emailService.sendNotionCollaboratorInvitedEmail(
          collab.email,
          inviterName,
          payload.pageTitle,
          payload.permission,
          joinUrl(this.getPublicAppUrl(), `notion/pages/${payload.pageId}`),
        );
      }
    }
  }

  private formatMeetingWhen(startsAt: string, timezone: string): string {
    try {
      return new Intl.DateTimeFormat('en-US', {
        dateStyle: 'full',
        timeStyle: 'short',
        timeZone: timezone || 'UTC',
      }).format(new Date(startsAt));
    } catch {
      return new Date(startsAt).toUTCString();
    }
  }

  private async handleMeetingEmailEvent(
    payload: {
      email: string;
      displayName?: string;
      userId?: string | null;
      meetingId: string;
      orgId: string;
      title: string;
      description?: string | null;
      startsAt: string;
      endsAt: string;
      timezone: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
      hostName: string;
      orgName: string;
      participantType: string;
      isLiveNow?: boolean;
      action?: string;
      seriesId?: string | null;
      icsRrule?: string | null;
    },
    kind: 'invited' | 'updated' | 'cancelled' | 'reminder',
  ): Promise<void> {
    const whenLabel = this.formatMeetingWhen(payload.startsAt, payload.timezone);
    const isExternal = payload.participantType === 'external';

    if (kind === 'reminder') {
      if (payload.userId) {
        const pref = await this.notifService.getOrCreatePreferences(
          payload.userId,
        );
        if (pref.inAppEnabled) {
          await this.notifService.create(
            payload.userId,
            payload.orgId,
            'meeting_reminder',
            'Meeting starts in 15 minutes',
            payload.title,
            'meeting',
            payload.meetingId,
            { joinUrl: payload.joinUrl },
          );
        }
      }
      await this.emailService.sendMeetingReminderEmail(
        payload.email,
        payload.orgName,
        {
          title: payload.title,
          hostName: payload.hostName,
          whenLabel,
          joinUrl: payload.joinUrl,
          passcode: payload.passcode,
          passcodeEnabled: payload.passcodeEnabled,
        },
      );
      return;
    }

    if (payload.userId && kind === 'invited') {
      const pref = await this.notifService.getOrCreatePreferences(
        payload.userId,
      );
      if (pref.inAppEnabled) {
        await this.notifService.create(
          payload.userId,
          payload.orgId,
          'meeting_invited',
          payload.isLiveNow ? 'Join meeting now' : 'Meeting invitation',
          payload.title,
          'meeting',
          payload.meetingId,
          { joinUrl: payload.joinUrl },
        );
      }
    }

    let headline = `Meeting invitation: ${payload.title}`;
    let ctaLabel = 'Join meeting';
    let subject = `[${payload.orgName}] Meeting invitation: ${payload.title}`;
    if (kind === 'updated') {
      headline = `Meeting updated: ${payload.title}`;
      subject = `[${payload.orgName}] Meeting updated: ${payload.title}`;
    } else if (kind === 'cancelled') {
      headline = `Meeting cancelled: ${payload.title}`;
      ctaLabel = 'View details';
      subject = `[${payload.orgName}] Meeting cancelled: ${payload.title}`;
    } else if (payload.isLiveNow) {
      headline = `Meeting in progress: ${payload.title}`;
      ctaLabel = 'Join now';
      subject = `[${payload.orgName}] Join now: ${payload.title}`;
    }

    await this.emailService.sendMeetingInvitationEmail(
      payload.email,
      subject,
      {
        headline,
        hostName: payload.hostName,
        orgName: payload.orgName,
        title: payload.title,
        description: payload.description,
        whenLabel,
        joinUrl: payload.joinUrl,
        passcode: payload.passcode,
        passcodeEnabled: payload.passcodeEnabled,
        ctaLabel,
        isExternal,
      },
      kind === 'cancelled'
        ? undefined
        : {
            uid: `meeting-${payload.seriesId || payload.meetingId}@rwptms`,
            startsAt: new Date(payload.startsAt),
            endsAt: new Date(payload.endsAt),
            rrule: payload.icsRrule ?? null,
          },
    );
  }

  @EventPattern('meeting.invited')
  async onMeetingInvited(
    @Payload()
    payload: {
      email: string;
      userId?: string | null;
      meetingId: string;
      orgId: string;
      title: string;
      description?: string | null;
      startsAt: string;
      endsAt: string;
      timezone: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
      hostName: string;
      orgName: string;
      participantType: string;
      isLiveNow?: boolean;
    },
  ) {
    await this.handleMeetingEmailEvent(payload, 'invited');
  }

  @EventPattern('meeting.updated')
  async onMeetingUpdated(
    @Payload()
    payload: {
      email: string;
      userId?: string | null;
      meetingId: string;
      orgId: string;
      title: string;
      description?: string | null;
      startsAt: string;
      endsAt: string;
      timezone: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
      hostName: string;
      orgName: string;
      participantType: string;
    },
  ) {
    await this.handleMeetingEmailEvent(payload, 'updated');
  }

  @EventPattern('meeting.cancelled')
  async onMeetingCancelled(
    @Payload()
    payload: {
      email: string;
      meetingId: string;
      orgId: string;
      title: string;
      description?: string | null;
      startsAt: string;
      endsAt: string;
      timezone: string;
      joinUrl: string;
      passcodeEnabled: boolean;
      hostName: string;
      orgName: string;
      participantType: string;
    },
  ) {
    await this.handleMeetingEmailEvent(payload, 'cancelled');
  }

  @EventPattern('meeting.reminder_due')
  async onMeetingReminder(
    @Payload()
    payload: {
      email: string;
      userId?: string | null;
      meetingId: string;
      orgId: string;
      title: string;
      startsAt: string;
      endsAt: string;
      timezone: string;
      joinUrl: string;
      passcode?: string | null;
      passcodeEnabled: boolean;
      hostName: string;
      orgName: string;
      participantType: string;
    },
  ) {
    await this.handleMeetingEmailEvent(payload, 'reminder');
  }

  // —— MessagePattern: notifications ——
  @MessagePattern(NATS_PATTERNS.NOTIF.LIST)
  async list(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      page?: number;
      limit?: number;
      unreadOnly?: boolean;
    },
  ) {
    return this.notifService.list(
      payload.userId,
      payload.orgId,
      payload.page ?? 1,
      payload.limit ?? 20,
      payload.unreadOnly ?? false,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.MARK_READ)
  async markRead(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    return this.notifService.markRead(
      payload.id,
      payload.userId,
      payload.orgId,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.MARK_ALL_READ)
  async markAllRead(@Payload() payload: { userId: string; orgId: string }) {
    await this.notifService.markAllRead(payload.userId, payload.orgId);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.DISMISS)
  async dismiss(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    return this.notifService.dismiss(payload.id, payload.userId, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.GET_PREFERENCES)
  async getPreferences(@Payload() payload: { userId: string; orgId: string }) {
    return this.notifService.getOrCreatePreferences(payload.userId);
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.UPDATE_PREFERENCES)
  async updatePreferences(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      emailEnabled?: boolean;
      inAppEnabled?: boolean;
      taskOverdue?: boolean;
      taskAssigned?: boolean;
      kpiBreach?: boolean;
      reportReady?: boolean;
      dailySummary?: boolean;
      chatMessages?: boolean;
      dmMessages?: boolean;
    },
  ) {
    return this.notifService.updatePreferences(
      payload.userId,
      payload.orgId,
      payload,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.GET_UNREAD_COUNT)
  async getUnreadCount(@Payload() payload: { userId: string; orgId: string }) {
    return this.notifService.getUnreadCount(payload.userId, payload.orgId);
  }

  // —— MessagePattern: webhooks ——
  @MessagePattern(NATS_PATTERNS.NOTIF.LIST_WEBHOOKS)
  async listWebhooks(@Payload() payload: { userId: string; orgId: string }) {
    return this.webhookService.listByOrg(payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.CREATE_WEBHOOK)
  async createWebhook(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      name: string;
      url: string;
      secret: string;
      events: string[];
    },
  ) {
    return this.webhookService.create(payload.orgId, payload.userId, {
      name: payload.name,
      url: payload.url,
      secret: payload.secret,
      events: payload.events ?? [],
    });
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.UPDATE_WEBHOOK)
  async updateWebhook(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      id: string;
      name?: string;
      url?: string;
      secret?: string;
      events?: string[];
      isActive?: boolean;
    },
  ) {
    return this.webhookService.update(payload.id, payload.orgId, {
      name: payload.name,
      url: payload.url,
      secret: payload.secret,
      events: payload.events,
      isActive: payload.isActive,
    });
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.DELETE_WEBHOOK)
  async deleteWebhook(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    await this.webhookService.delete(payload.id, payload.orgId);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.TEST_WEBHOOK)
  async testWebhook(
    @Payload() payload: { userId: string; orgId: string; id: string },
  ) {
    const webhooks = await this.webhookService.listByOrg(payload.orgId);
    const w = webhooks.find((x) => x.id === payload.id);
    if (!w) return { ok: false, error: 'Webhook not found' };
    const result = await this.webhookService.deliverWebhook(w.id, 'test', {
      message: 'Test delivery from RWPTMS',
      ts: new Date().toISOString(),
    });
    return { ok: result.success };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.LIST_DELIVERIES)
  async listDeliveries(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      webhookId: string;
      limit?: number;
    },
  ) {
    return this.webhookService.listDeliveries(
      payload.webhookId,
      payload.orgId,
      payload.limit ?? 50,
    );
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.RETRY_DELIVERY)
  async retryDelivery(
    @Payload() payload: { userId: string; orgId: string; deliveryId: string },
  ) {
    await this.webhookService.retryDelivery(payload.deliveryId, payload.orgId);
    return { ok: true };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.SEND_GDPR_EXPORT_READY)
  async sendGdprExportReady(
    @Payload()
    payload: {
      email: string;
      downloadUrl: string;
      expiresInMinutes?: number;
    },
  ) {
    const email = payload.email?.trim();
    if (!email || !payload.downloadUrl?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'email and downloadUrl are required',
      });
    }
    await this.emailService.sendGdprExportReadyEmail(
      email,
      payload.downloadUrl,
      payload.expiresInMinutes ?? 60,
    );
    return { sent: true };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const [notifications, webhooks] = await Promise.all([
      this.notificationRepo.find({ where: { organizationId: orgId }, take: 5000 }),
      this.webhookRepo.find({ where: { organizationId: orgId } }),
    ]);
    const webhookIds = webhooks.map((w) => w.id);
    const deliveries = webhookIds.length
      ? await this.deliveryRepo.find({ where: { webhookId: In(webhookIds) }, take: 2000 })
      : [];
    return {
      notifications,
      webhooks,
      deliveries,
      exportedAt: new Date().toISOString(),
    };
  }

  @MessagePattern(NATS_PATTERNS.NOTIF.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const webhookIds = (
      await this.webhookRepo.find({ where: { organizationId: orgId }, select: ['id'] })
    ).map((w) => w.id);
    if (webhookIds.length > 0) {
      await this.deliveryRepo.delete({ webhookId: In(webhookIds) });
    }
    await this.webhookRepo.delete({ organizationId: orgId });
    const result = await this.notificationRepo.delete({ organizationId: orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      notificationsRemoved: result.affected ?? 0,
    };
  }
}
