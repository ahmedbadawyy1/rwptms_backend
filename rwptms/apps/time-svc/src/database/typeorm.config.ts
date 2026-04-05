import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { WorkSession, WorkSessionBreak, TaskSession } from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.TIME_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5437/rwptms_time',
  entities: [WorkSession, WorkSessionBreak, TaskSession],
  migrations: ['apps/time-svc/src/database/migrations/*.ts'],
});
