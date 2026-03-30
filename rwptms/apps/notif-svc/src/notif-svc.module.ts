import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Queue, Worker } from 'bullmq';
import Redis from 'ioredis';
import {
  Notification,
  NotificationPreference,
  Webhook,
  WebhookDelivery,
} from './entities';
import { NotifSvcController } from './notif-svc.controller';
import { EmailService } from './services/email.service';
import { CryptoService } from './services/crypto.service';
import { NotificationService } from './services/notification.service';
import { WebhookService } from './services/webhook.service';

const QUEUE_NAME = 'webhook-deliveries';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('NOTIF_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5441/rwptms_notif',
        entities: [
          Notification,
          NotificationPreference,
          Webhook,
          WebhookDelivery,
        ],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Notification,
      NotificationPreference,
      Webhook,
      WebhookDelivery,
    ]),
  ],
  controllers: [NotifSvcController],
  providers: [
    EmailService,
    CryptoService,
    NotificationService,
    WebhookService,
    {
      provide: 'REDIS',
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        return new Redis(url);
      },
      inject: [ConfigService],
    },
    {
      provide: 'WEBHOOK_QUEUE',
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        const u = new URL(url);
        return new Queue(QUEUE_NAME, {
          connection: {
            host: u.hostname || 'localhost',
            port: parseInt(u.port || '6379', 10),
          },
        });
      },
      inject: [ConfigService],
    },
    {
      provide: 'WEBHOOK_WORKER',
      useFactory: (config: ConfigService, webhookService: WebhookService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        const u = new URL(url);
        const worker = new Worker(
          QUEUE_NAME,
          async (job) => {
            const { webhookId, event, payload, attemptCount } = job.data;
            await webhookService.deliverWebhook(
              webhookId,
              event,
              payload,
              attemptCount,
            );
          },
          {
            connection: {
              host: u.hostname || 'localhost',
              port: parseInt(u.port || '6379', 10),
            },
          },
        );
        return worker;
      },
      inject: [ConfigService, WebhookService],
    },
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'USER_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'TASK_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'PROJECT_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class NotifSvcModule {}
