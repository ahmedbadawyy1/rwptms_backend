import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { NotionSvcController } from './notion-svc.controller';
import {
  Page,
  Block,
  PageShareLink,
  PageCollaborator,
  PageComment,
} from './entities';
import { PermissionService } from './services/permission.service';
import { PageService } from './services/page.service';
import { BlockService } from './services/block.service';
import { ShareLinkService } from './services/share-link.service';
import { CollaboratorService } from './services/collaborator.service';
import { CommentService } from './services/comment.service';
import { ReminderCronService } from './services/reminder-cron.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('NOTION_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5444/rwptms_notion',
        entities: [Page, Block, PageShareLink, PageCollaborator, PageComment],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Page,
      Block,
      PageShareLink,
      PageCollaborator,
      PageComment,
    ]),
  ],
  controllers: [NotionSvcController],
  providers: [
    PermissionService,
    PageService,
    BlockService,
    ShareLinkService,
    CollaboratorService,
    CommentService,
    ReminderCronService,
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
export class NotionSvcModule {}
