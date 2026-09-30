import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { MeetingSvcController } from './meeting-svc.controller';
import { MeetingHttpController } from './meeting-http.controller';
import {
  Meeting,
  MeetingParticipant,
  MeetingChatAudit,
  MeetingRecordingEvent,
  MeetingRecording,
  MeetingEngagementEvent,
  MeetingAttachment,
  MeetingModerationEvent,
  OrgMeetPolicy,
  PersonalMeetOrg,
  TaskioIdentity,
  MeetingInvitation,
} from './entities';
import { MeetingService } from './services/meeting.service';
import { ReminderCronService } from './services/reminder-cron.service';
import { RedisService } from './services/redis.service';
import { MeetingSessionService } from './services/meeting-session.service';
import { ChatService } from './services/chat.service';
import { RecordingEventService } from './services/recording-event.service';
import { EngagementService } from './services/engagement.service';
import { AttachmentService } from './services/attachment.service';
import { ExportService } from './services/export.service';
import { MeetingPdfExportService } from './services/meeting-pdf-export.service';
import { WhiteboardBridgeService } from './services/whiteboard-bridge.service';
import { WhiteboardPermissionService } from './services/whiteboard-permission.service';
import { LiveDocPermissionService } from './services/live-doc-permission.service';
import { MeetingRecordingService } from './services/meeting-recording.service';
import { MeetingModerationService } from './services/meeting-moderation.service';
import { MeetingCleanupCronService } from './services/meeting-cleanup-cron.service';
import { MeetingRecurrenceCronService } from './services/meeting-recurrence-cron.service';
import { OrgMeetPolicyService } from './services/org-meet-policy.service';
import { PersonalMeetOrgService } from './services/personal-meet-org.service';
import { TaskioIdentityService } from './services/taskio-identity.service';
import { MeetingIdentityService } from './services/meeting-identity.service';
import { TaskioMeetService } from './services/taskio-meet.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ScheduleModule.forRoot(),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('MEETING_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5445/rwptms_meeting',
        entities: [
          Meeting,
          MeetingParticipant,
          MeetingChatAudit,
          MeetingRecordingEvent,
          MeetingRecording,
          MeetingEngagementEvent,
          MeetingAttachment,
          MeetingModerationEvent,
          OrgMeetPolicy,
          PersonalMeetOrg,
          TaskioIdentity,
          MeetingInvitation,
        ],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Meeting,
      MeetingParticipant,
      MeetingChatAudit,
      MeetingRecordingEvent,
      MeetingRecording,
      MeetingEngagementEvent,
      MeetingAttachment,
      MeetingModerationEvent,
      OrgMeetPolicy,
      PersonalMeetOrg,
      TaskioIdentity,
      MeetingInvitation,
    ]),
  ],
  controllers: [MeetingSvcController, MeetingHttpController],
  providers: [
    MeetingService,
    ReminderCronService,
    MeetingRecurrenceCronService,
    RedisService,
    MeetingSessionService,
    ChatService,
    RecordingEventService,
    MeetingRecordingService,
    EngagementService,
    AttachmentService,
    ExportService,
    MeetingPdfExportService,
    WhiteboardBridgeService,
    WhiteboardPermissionService,
    LiveDocPermissionService,
    MeetingModerationService,
    OrgMeetPolicyService,
    PersonalMeetOrgService,
    TaskioIdentityService,
    MeetingIdentityService,
    TaskioMeetService,
    MeetingCleanupCronService,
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
    {
      provide: 'COLLAB_SERVICE',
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
export class MeetingSvcModule {}
