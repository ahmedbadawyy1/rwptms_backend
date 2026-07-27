import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { TimeSvcController } from './time-svc.controller';
import { TimesheetController } from './timesheet.controller';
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
} from './entities';
import { TimezoneService } from './services/timezone.service';
import { SessionMetricsService } from './services/session-metrics.service';
import { WorkforcePolicyService } from './services/workforce-policy.service';
import { TimesheetService } from './services/timesheet.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('TIME_DB_URL') ??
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
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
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
    ]),
  ],
  controllers: [TimeSvcController, TimesheetController],
  providers: [
    TimezoneService,
    SessionMetricsService,
    WorkforcePolicyService,
    TimesheetService,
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
      provide: 'AGENT_SERVICE',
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
  ],
})
export class TimeSvcModule {}
