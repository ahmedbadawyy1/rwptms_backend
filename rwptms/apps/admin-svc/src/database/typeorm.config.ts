import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import { AuditLog } from '../entities/audit-log.entity';
import { MonitoringPolicy } from '../entities/monitoring-policy.entity';
import { PolicyAcknowledgement } from '../entities/policy-acknowledgement.entity';
import { SystemSetting } from '../entities/system-setting.entity';
import { AgentVersion } from '../entities/agent-version.entity';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.ADMIN_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5442/rwptms_admin',
  entities: [
    AuditLog,
    MonitoringPolicy,
    PolicyAcknowledgement,
    SystemSetting,
    AgentVersion,
  ],
  migrations: ['apps/admin-svc/src/database/migrations/*.ts'],
});
