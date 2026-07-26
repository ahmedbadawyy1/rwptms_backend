import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { Queue, Worker } from 'bullmq';
import { ProjectPhaseBController } from './project-phase-b.controller';
import { ProjectSvcController } from './project-svc.controller';
import { AutomationEventsController } from './automation/automation-events.controller';
import {
  KanbanColumn,
  Project,
  ProjectBoard,
  ProjectKeySequence,
  ProjectLabel,
  ProjectMember,
  ProjectTeam,
  ProjectTeamMemberExclusion,
  ProjectVersion,
  Sprint,
  SprintSnapshot,
  AutomationRule,
  Workflow,
  ProjectFieldDefinition,
  ProjectTemplate,
  ProjectMilestone,
  ProjectRisk,
} from './entities';
import { ProjectService } from './services/project.service';
import { ColumnService } from './services/column.service';
import { AutomationService } from './services/automation.service';
import { AutomationSeedService } from './services/automation-seed.service';
import { AutomationCronService } from './automation/automation-cron.service';
import { ProjectPermissionService } from './services/project-permission.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('PROJECTS_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5435/rwptms_projects',
        entities: [
          Project,
          ProjectKeySequence,
          ProjectBoard,
          Sprint,
          SprintSnapshot,
          ProjectVersion,
          ProjectLabel,
          ProjectMember,
          ProjectTeam,
          ProjectTeamMemberExclusion,
          KanbanColumn,
          AutomationRule,
          Workflow,
          ProjectFieldDefinition,
          ProjectTemplate,
          ProjectMilestone,
          ProjectRisk,
        ],
        autoLoadEntities: true,
        /** Use migrations (`pnpm migration:run:project-svc`). Set DATABASE_SYNC=true only for local experiments. */
        synchronize:
          process.env.DATABASE_SYNC === 'true' &&
          process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Project,
      ProjectKeySequence,
      ProjectBoard,
      Sprint,
      SprintSnapshot,
      ProjectVersion,
      ProjectLabel,
      ProjectMember,
      ProjectTeam,
      ProjectTeamMemberExclusion,
      KanbanColumn,
      AutomationRule,
      Workflow,
      ProjectFieldDefinition,
      ProjectTemplate,
      ProjectMilestone,
      ProjectRisk,
    ]),
  ],
  controllers: [ProjectSvcController, AutomationEventsController, ProjectPhaseBController],
  providers: [
    ProjectService,
    ColumnService,
    ProjectPermissionService,
    AutomationService,
    AutomationSeedService,
    AutomationCronService,
    {
      provide: 'AUTOMATION_QUEUE',
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        const u = new URL(url);
        return new Queue(AutomationService.queueName(), {
          connection: {
            host: u.hostname || 'localhost',
            port: parseInt(u.port || '6379', 10),
          },
        });
      },
      inject: [ConfigService],
    },
    {
      provide: 'AUTOMATION_WORKER',
      useFactory: (config: ConfigService, automation: AutomationService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        const u = new URL(url);
        const worker = new Worker(
          AutomationService.queueName(),
          async (job) => {
            await automation.processJob(job.data);
          },
          {
            connection: {
              host: u.hostname || 'localhost',
              port: parseInt(u.port || '6379', 10),
            },
          },
        );
        return worker;
      },
      inject: [ConfigService, AutomationService],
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
    {
      provide: 'TIME_SERVICE',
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
    {
      provide: 'BILLING_SERVICE',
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
export class ProjectSvcModule {}
