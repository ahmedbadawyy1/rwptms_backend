import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { TaskSvcController } from './task-svc.controller';
import { TaskSvcService } from './task-svc.service';
import {
  Issue,
  IssueComment,
  IssueLink,
  IssueAttachment,
  IssueWatcher,
  IssueStatusHistory,
  IssueActivity,
  Worklog,
  IssueSequence,
  WorklogPeriodLock,
} from './entities';
import { TaskService } from './services/task.service';
import { TaskStateMachineService } from './services/task-state-machine.service';
import { IssueSequenceService } from './services/issue-sequence.service';
import { IssueService } from './services/issue.service';
import { IssueActivityService } from './services/issue-activity.service';
import { TaskRecurrenceCron } from './task-recurrence.cron';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('TASKS_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5436/rwptms_tasks',
        entities: [
          Issue,
          IssueSequence,
          IssueComment,
          Worklog,
          IssueLink,
          IssueAttachment,
          IssueWatcher,
          IssueStatusHistory,
          IssueActivity,
          WorklogPeriodLock,
        ],
        autoLoadEntities: true,
        /** Use migrations (`pnpm migration:run:task-svc`). Set DATABASE_SYNC=true to opt in. */
        synchronize:
          process.env.DATABASE_SYNC === 'true' &&
          process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Issue,
      IssueSequence,
      IssueComment,
      Worklog,
      IssueLink,
      IssueAttachment,
      IssueWatcher,
      IssueStatusHistory,
      IssueActivity,
      WorklogPeriodLock,
    ]),
  ],
  controllers: [TaskSvcController],
  providers: [
    TaskSvcService,
    TaskService,
    TaskStateMachineService,
    IssueSequenceService,
    IssueService,
    IssueActivityService,
    TaskRecurrenceCron,
    {
      provide: 'PROJECT_SERVICE',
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
  ],
})
export class TaskSvcModule {}
