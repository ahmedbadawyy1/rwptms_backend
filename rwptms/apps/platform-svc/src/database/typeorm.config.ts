import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { PlatformOperator, PlatformRefreshToken, PlatformAuditEvent } from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.PLATFORM_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5456/rwptms_platform',
  entities: [PlatformOperator, PlatformRefreshToken, PlatformAuditEvent],
  migrations: ['apps/platform-svc/src/database/migrations/*.ts'],
});
