import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import Redis from 'ioredis';
import {
  ProductivityReport,
  AppUsageSummary,
  KpiThreshold,
  KpiAlert,
  ReportExport,
  ProductivityTarget,
  StandupSummary,
  SavedView,
  DashboardWidget,
  ProductivityPrivacySetting,
} from './entities';
import { ReportSvcController } from './report-svc.controller';
import { ReportViewsController } from './report-views.controller';
import { ReportSvcService } from './report-svc.service';
import { ReportGeneratorService } from './services/report-generator.service';
import { KpiEvaluatorService } from './services/kpi-evaluator.service';
import { ReportExportProcessor } from './services/report-export.processor';
import { ProductivityExportDataService } from './services/productivity-export-data.service';
import { OrgDailyDigestService } from './services/org-daily-digest.service';
import { ReportSvcCron } from './report-svc.cron';
import { ProjectReportsService } from './services/project-reports.service';
import { TimeIntelligenceService } from './services/time-intelligence.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('REPORTS_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5440/rwptms_reports',
        entities: [
          ProductivityReport,
          AppUsageSummary,
          KpiThreshold,
          KpiAlert,
          ReportExport,
          ProductivityTarget,
          StandupSummary,
          SavedView,
          DashboardWidget,
          ProductivityPrivacySetting,
        ],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      ProductivityReport,
      AppUsageSummary,
      KpiThreshold,
      KpiAlert,
      ReportExport,
      ProductivityTarget,
      StandupSummary,
      SavedView,
      DashboardWidget,
      ProductivityPrivacySetting,
    ]),
  ],
  controllers: [ReportSvcController, ReportViewsController],
  providers: [
    ReportSvcService,
    ReportGeneratorService,
    KpiEvaluatorService,
    ProductivityExportDataService,
    OrgDailyDigestService,
    ReportExportProcessor,
    ReportSvcCron,
    ProjectReportsService,
    TimeIntelligenceService,
    {
      provide: 'REDIS',
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        return new Redis(url);
      },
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
    {
      provide: 'ADMIN_SERVICE',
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
  ],
})
export class ReportSvcModule {}
