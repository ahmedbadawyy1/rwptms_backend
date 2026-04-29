import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import {
  Notification,
  NotificationPreference,
  type NotificationType,
  type NotificationStatus,
} from '../entities';

@Injectable()
export class NotificationService {
  constructor(
    @InjectRepository(Notification)
    private readonly notifRepo: Repository<Notification>,
    @InjectRepository(NotificationPreference)
    private readonly prefRepo: Repository<NotificationPreference>,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
  ) {}

  async getOrCreatePreferences(
    userId: string,
  ): Promise<NotificationPreference> {
    let pref = await this.prefRepo.findOne({ where: { userId } });
    if (!pref) {
      pref = this.prefRepo.create({
        userId,
        emailEnabled: true,
        inAppEnabled: true,
        taskOverdue: true,
        taskAssigned: true,
        kpiBreach: true,
        reportReady: true,
        dailySummary: true,
        chatMessages: true,
        dmMessages: true,
      });
      await this.prefRepo.save(pref);
    }
    return pref;
  }

  async create(
    userId: string,
    organizationId: string,
    type: NotificationType,
    title: string,
    body: string | null = null,
    referenceType: string | null = null,
    referenceId: string | null = null,
    data: Record<string, unknown> | null = null,
  ): Promise<Notification> {
    const notif = this.notifRepo.create({
      userId,
      organizationId,
      type,
      status: 'unread',
      title,
      body,
      referenceType,
      referenceId,
      data,
    });
    const saved = await this.notifRepo.save(notif);
    this.eventClient.emit('notification.created', {
      userId,
      notification: saved,
    });
    return saved;
  }

  async list(
    userId: string,
    organizationId: string,
    page = 1,
    limit = 20,
    unreadOnly = false,
  ): Promise<{
    data: Notification[];
    meta: { total: number; page: number; limit: number };
  }> {
    const qb = this.notifRepo
      .createQueryBuilder('n')
      .where('n.user_id = :userId', { userId })
      .andWhere('n.organization_id = :organizationId', { organizationId })
      .orderBy('n.created_at', 'DESC');
    if (unreadOnly) {
      qb.andWhere('n.status = :status', { status: 'unread' });
    }
    const total = await qb.getCount();
    const data = await qb
      .skip((page - 1) * limit)
      .take(limit)
      .getMany();
    return {
      data,
      meta: { total, page, limit },
    };
  }

  async markRead(
    id: string,
    userId: string,
    organizationId: string,
  ): Promise<Notification | null> {
    const notif = await this.notifRepo.findOne({
      where: { id, userId, organizationId },
    });
    if (!notif) return null;
    notif.status = 'read';
    notif.readAt = new Date();
    return this.notifRepo.save(notif);
  }

  async markAllRead(userId: string, organizationId: string): Promise<void> {
    await this.notifRepo.update(
      { userId, organizationId, status: 'unread' },
      { status: 'read', readAt: new Date() },
    );
  }

  async dismiss(
    id: string,
    userId: string,
    organizationId: string,
  ): Promise<Notification | null> {
    const notif = await this.notifRepo.findOne({
      where: { id, userId, organizationId },
    });
    if (!notif) return null;
    notif.status = 'dismissed';
    return this.notifRepo.save(notif);
  }

  async getUnreadCount(
    userId: string,
    organizationId: string,
  ): Promise<number> {
    return this.notifRepo.count({
      where: { userId, organizationId, status: 'unread' },
    });
  }

  async updatePreferences(
    userId: string,
    organizationId: string,
    data: Partial<{
      emailEnabled: boolean;
      inAppEnabled: boolean;
      taskOverdue: boolean;
      taskAssigned: boolean;
      kpiBreach: boolean;
      reportReady: boolean;
      dailySummary: boolean;
      chatMessages: boolean;
      dmMessages: boolean;
    }>,
  ): Promise<NotificationPreference> {
    const pref = await this.getOrCreatePreferences(userId);
    if (data.emailEnabled != null) pref.emailEnabled = data.emailEnabled;
    if (data.inAppEnabled != null) pref.inAppEnabled = data.inAppEnabled;
    if (data.taskOverdue != null) pref.taskOverdue = data.taskOverdue;
    if (data.taskAssigned != null) pref.taskAssigned = data.taskAssigned;
    if (data.kpiBreach != null) pref.kpiBreach = data.kpiBreach;
    if (data.reportReady != null) pref.reportReady = data.reportReady;
    if (data.dailySummary != null) pref.dailySummary = data.dailySummary;
    if (data.chatMessages != null) pref.chatMessages = data.chatMessages;
    if (data.dmMessages != null) pref.dmMessages = data.dmMessages;
    return this.prefRepo.save(pref);
  }
}
