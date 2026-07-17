import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Injectable, Logger } from '@nestjs/common';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { CollabSvcController } from './collab-svc.controller';
import { CollabGateway } from './collab.gateway';
import { CollabService } from './services/collab.service';
import { Whiteboard } from './entities/whiteboard.entity';
import { LiveDocMeta } from './entities/live-doc-meta.entity';

@Injectable()
class CollabCleanupCron {
  private readonly logger = new Logger(CollabCleanupCron.name);
  constructor(private readonly collabService: CollabService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async purge() {
    const n = await this.collabService.purgeExpiredWhiteboards();
    if (n) this.logger.log(`Purged ${n} expired whiteboards`);
  }
}

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('COLLAB_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5446/rwptms_collab',
        entities: [Whiteboard, LiveDocMeta],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([Whiteboard, LiveDocMeta]),
  ],
  controllers: [CollabSvcController],
  providers: [
    CollabService,
    CollabGateway,
    CollabCleanupCron,
    {
      provide: 'MEETING_SERVICE',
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
export class CollabSvcModule {}
