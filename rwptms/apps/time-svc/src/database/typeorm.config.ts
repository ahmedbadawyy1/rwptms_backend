import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
import {
  AttendanceDispute,
  AttendanceDisputeAudit,
  HolidayCalendar,
  LeaveRequest,
  LocationPolicy,
  RateCard,
  SessionReconciliationLog,
  Shift,
  ShiftAssignment,
  TaskSession,
  TimesheetAudit,
  TimesheetEntry,
  TimesheetPeriod,
  TimesheetPolicy,
  WorkModePolicy,
  WorkSession,
  WorkSessionBreak,
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.TIME_DB_URL ??
    'postgresql://rwptms:rwptms_secret@localhost:5437/rwptms_time',
  entities: [
    WorkSession,
    WorkSessionBreak,
    TaskSession,
    Shift,
    ShiftAssignment,
    LocationPolicy,
    LeaveRequest,
    HolidayCalendar,
    WorkModePolicy,
    AttendanceDispute,
    AttendanceDisputeAudit,
    SessionReconciliationLog,
    TimesheetPeriod,
    TimesheetEntry,
    TimesheetAudit,
    TimesheetPolicy,
    RateCard,
  ],
  migrations: ['apps/time-svc/src/database/migrations/*.ts'],
});
