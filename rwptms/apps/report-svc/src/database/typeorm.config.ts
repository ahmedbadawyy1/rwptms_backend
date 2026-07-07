import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  ProductivityReport,
  AppUsageSummary,
  KpiThreshold,
  KpiAlert,
  ReportExport,
  ProductivityTarget,
  StandupSummary,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.REPORTS_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5440/rwptms_reports',
  entities: [
    ProductivityReport,
    AppUsageSummary,
    KpiThreshold,
    KpiAlert,
    ReportExport,
    ProductivityTarget,
    StandupSummary,
  ],
  migrations: ['apps/report-svc/src/database/migrations/*.ts'],
});
