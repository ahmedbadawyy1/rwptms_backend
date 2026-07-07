import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { S3Client } from '@aws-sdk/client-s3';
import { resolveS3Config } from '@rwptms/shared';
import { ComplianceJob } from './entities';
import { ComplianceSvcController } from './compliance-svc.controller';
import { ExportOrchestratorService } from './services/export-orchestrator.service';
import { DeleteSagaService } from './services/delete-saga.service';

function natsClientProvider(token: string) {
  return {
    provide: token,
    useFactory: (config: ConfigService) =>
      ClientProxyFactory.create({
        transport: Transport.NATS,
        options: {
          servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
        },
      }),
    inject: [ConfigService],
  };
}

const NATS_CLIENTS = [
  'USER_SERVICE',
  'PROJECT_SERVICE',
  'TASK_SERVICE',
  'TIME_SERVICE',
  'AGENT_SERVICE',
  'SCREENSHOT_SERVICE',
  'REPORT_SERVICE',
  'NOTIF_SERVICE',
  'ADMIN_SERVICE',
  'COMM_SERVICE',
  'NOTION_SERVICE',
  'SUPPORT_SERVICE',
  'MEETING_SERVICE',
  'BILLING_SERVICE',
  'AUTH_SERVICE',
  'PLATFORM_SERVICE',
] as const;

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('COMPLIANCE_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5458/rwptms_compliance',
        entities: [ComplianceJob],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([ComplianceJob]),
  ],
  controllers: [ComplianceSvcController],
  providers: [
    ExportOrchestratorService,
    DeleteSagaService,
    {
      provide: 'EXPORT_S3',
      useFactory: (config: ConfigService) => {
        const resolved = resolveS3Config(
          config,
          config.get<string>('COMPLIANCE_EXPORT_BUCKET') ?? 'rwptms-exports',
        );
        return new S3Client(resolved.clientConfig);
      },
      inject: [ConfigService],
    },
    ...NATS_CLIENTS.map((token) => natsClientProvider(token)),
  ],
})
export class ComplianceSvcModule {}
