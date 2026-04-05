import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  Notification,
  NotificationPreference,
  Webhook,
  WebhookDelivery,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.NOTIF_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5441/rwptms_notif',
  entities: [Notification, NotificationPreference, Webhook, WebhookDelivery],
  migrations: ['apps/notif-svc/src/database/migrations/*.ts'],
});
