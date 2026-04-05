import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { ActivityLog } from '../entities/activity-log.entity';
import { AppClassification } from '../entities/app-classification.entity';
import { AgentInstallation } from '../entities/agent-installation.entity';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.AGENT_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5438/rwptms_agent',
  entities: [ActivityLog, AppClassification, AgentInstallation],
  migrations: ['apps/agent-svc/src/database/migrations/*.ts'],
});
