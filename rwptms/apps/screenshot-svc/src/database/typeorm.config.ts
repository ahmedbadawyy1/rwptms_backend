import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { Screenshot } from '../entities/screenshot.entity';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.SCREENSHOTS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5439/rwptms_screenshots',
  entities: [Screenshot],
  migrations: ['apps/screenshot-svc/src/database/migrations/*.ts'],
});
