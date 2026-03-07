import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import Redis from 'ioredis';
import { AgentSvcController } from './agent-svc.controller';
import { AgentSvcService } from './agent-svc.service';
import { ActivityLog, AppClassification, AgentInstallation } from './entities';
import { ClassifierService } from './services/classifier.service';
import { ActivityService } from './services/activity.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('AGENT_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5438/rwptms_agent',
        entities: [ActivityLog, AppClassification, AgentInstallation],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([ActivityLog, AppClassification, AgentInstallation]),
  ],
  controllers: [AgentSvcController],
  providers: [
    AgentSvcService,
    ClassifierService,
    ActivityService,
    {
      provide: 'REDIS',
      useFactory: (config: ConfigService) => {
        const url = config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
        return new Redis(url);
      },
      inject: [ConfigService],
    },
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: { servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'] },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'TIME_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: { servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'] },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'ADMIN_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: { servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'] },
        }),
      inject: [ConfigService],
    },
  ],
})
export class AgentSvcModule {}
