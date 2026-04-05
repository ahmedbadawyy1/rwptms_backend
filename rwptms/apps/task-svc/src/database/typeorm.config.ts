import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  Task,
  TaskComment,
  TaskDependency,
  TaskHistory,
  TaskAttachment,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.TASKS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5436/rwptms_tasks',
  entities: [Task, TaskDependency, TaskComment, TaskAttachment, TaskHistory],
  migrations: ['apps/task-svc/src/database/migrations/*.ts'],
});
