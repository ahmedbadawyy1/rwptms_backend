import { Injectable, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Queue } from 'bullmq';
import * as crypto from 'crypto';
import { RpcException } from '@nestjs/microservices';
import { Webhook, WebhookDelivery } from '../entities';
import { CryptoService } from './crypto.service';

const RETRY_DELAYS_MS = [
  0,
  5 * 60 * 1000,
  30 * 60 * 1000,
  2 * 60 * 60 * 1000,
  24 * 60 * 60 * 1000,
];
const MAX_ATTEMPTS = 5;

export interface WebhookJobPayload {
  webhookId: string;
  event: string;
  payload: Record<string, unknown>;
  attemptCount: number;
}

@Injectable()
export class WebhookService {
  constructor(
    @InjectRepository(Webhook)
    private readonly webhookRepo: Repository<Webhook>,
    @InjectRepository(WebhookDelivery)
    private readonly deliveryRepo: Repository<WebhookDelivery>,
    private readonly crypto: CryptoService,
    @Inject('WEBHOOK_QUEUE') private readonly queue: Queue,
  ) {}

  encryptSecret(plainSecret: string): string {
    return this.crypto.encrypt(plainSecret);
  }

  async listByOrg(organizationId: string): Promise<Webhook[]> {
    return this.webhookRepo.find({
      where: { organizationId },
      order: { createdAt: 'DESC' },
    });
  }

  async create(
    organizationId: string,
    createdBy: string,
    data: { name: string; url: string; secret: string; events: string[] },
  ): Promise<Webhook> {
    const webhook = this.webhookRepo.create({
      organizationId,
      createdBy,
      name: data.name,
      url: data.url,
      secret: this.crypto.encrypt(data.secret),
      events: data.events ?? [],
      isActive: true,
    });
    return this.webhookRepo.save(webhook);
  }

  async update(
    id: string,
    organizationId: string,
    data: Partial<{
      name: string;
      url: string;
      secret: string;
      events: string[];
      isActive: boolean;
    }>,
  ): Promise<Webhook> {
    const webhook = await this.webhookRepo.findOne({
      where: { id, organizationId },
    });
    if (!webhook) throw new RpcException({ code: 'NOT_FOUND', message: 'Webhook not found' });
    if (data.name != null) webhook.name = data.name;
    if (data.url != null) webhook.url = data.url;
    if (data.secret != null) webhook.secret = this.crypto.encrypt(data.secret);
    if (data.events != null) webhook.events = data.events;
    if (data.isActive != null) webhook.isActive = data.isActive;
    return this.webhookRepo.save(webhook);
  }

  async delete(id: string, organizationId: string): Promise<void> {
    await this.webhookRepo.delete({ id, organizationId });
  }

  async listDeliveries(
    webhookId: string,
    organizationId: string,
    limit = 50,
  ): Promise<WebhookDelivery[]> {
    const webhook = await this.webhookRepo.findOne({
      where: { id: webhookId, organizationId },
    });
    if (!webhook) return [];
    return this.deliveryRepo.find({
      where: { webhookId },
      order: { createdAt: 'DESC' },
      take: limit,
    });
  }

  async deliverWebhook(
    webhookId: string,
    event: string,
    payload: Record<string, unknown>,
    attemptCount = 1,
  ): Promise<{ success: boolean; deliveryId?: string }> {
    const webhook = await this.webhookRepo.findOne({
      where: { id: webhookId },
    });
    if (!webhook || !webhook.isActive) {
      return { success: false };
    }
    const secret = this.crypto.decrypt(webhook.secret);
    const payloadStr = JSON.stringify(payload);
    const signature = 'sha256=' + this.crypto.hmacSha256(secret, payloadStr);
    const deliveryId = crypto.randomUUID();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    let httpStatus: number | null = null;
    let responseBody: string | null = null;
    try {
      const res = await fetch(webhook.url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-RWPTMS-Signature': signature,
          'X-RWPTMS-Event': event,
          'X-RWPTMS-Delivery': deliveryId,
        },
        body: payloadStr,
        signal: controller.signal,
      });
      clearTimeout(timeout);
      httpStatus = res.status;
      responseBody = await res.text();
      const delivery = this.deliveryRepo.create({
        webhookId,
        event,
        payload,
        httpStatus,
        responseBody: responseBody.slice(0, 10000),
        attemptCount,
        deliveredAt: res.ok ? new Date() : null,
      });
      await this.deliveryRepo.save(delivery);
      if (!res.ok && attemptCount < MAX_ATTEMPTS) {
        const delay =
          RETRY_DELAYS_MS[Math.min(attemptCount, RETRY_DELAYS_MS.length - 1)];
        await this.queue.add(
          'deliver',
          { webhookId, event, payload, attemptCount: attemptCount + 1 },
          { delay },
        );
      } else if (!res.ok && attemptCount >= MAX_ATTEMPTS) {
        await this.webhookRepo.update(webhookId, { isActive: false });
        return { success: false, deliveryId: delivery.id };
      }
      return { success: res.ok, deliveryId: delivery.id };
    } catch (err) {
      clearTimeout(timeout);
      const delivery = this.deliveryRepo.create({
        webhookId,
        event,
        payload,
        httpStatus,
        responseBody:
          responseBody ??
          (err instanceof Error ? err.message : String(err)).slice(0, 2000),
        attemptCount,
        deliveredAt: null,
      });
      await this.deliveryRepo.save(delivery);
      if (attemptCount < MAX_ATTEMPTS) {
        const delay =
          RETRY_DELAYS_MS[Math.min(attemptCount, RETRY_DELAYS_MS.length - 1)];
        await this.queue.add(
          'deliver',
          { webhookId, event, payload, attemptCount: attemptCount + 1 },
          { delay },
        );
      } else {
        await this.webhookRepo.update(webhookId, { isActive: false });
      }
      return { success: false, deliveryId: delivery.id };
    }
  }

  async retryDelivery(
    deliveryId: string,
    organizationId: string,
  ): Promise<void> {
    const delivery = await this.deliveryRepo.findOne({
      where: { id: deliveryId },
      relations: ['webhook'],
    });
    if (
      !delivery?.webhook ||
      delivery.webhook.organizationId !== organizationId
    )
      return;
    const { webhookId, event, payload, attemptCount } = delivery;
    await this.queue.add(
      'deliver',
      { webhookId, event, payload, attemptCount: attemptCount + 1 },
      { delay: 0 },
    );
  }
}
