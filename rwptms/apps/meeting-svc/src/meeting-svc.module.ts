import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { MeetingSvcController } from './meeting-svc.controller';
import { MeetingHttpController } from './meeting-http.controller';
import { MeetingMetricsController } from './meeting-metrics.controller';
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
  MeetingBan,
  MeetingTranscriptSegment,
  MeetingMinutes,
  MeetingBreakoutSession,
  MeetingBreakoutAssignment,
  MeetingPoll,
  MeetingPollVote,
  MeetingQuestion,
  MeetingQuestionVote,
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
import { MeetingHostService } from './services/meeting-host.service';
import { MeetingScreenShareService } from './services/meeting-screen-share.service';
import { MeetingBanService } from './services/meeting-ban.service';
import { MeetingCohostService } from './services/meeting-cohost.service';
import { MeetingReactionsService } from './services/meeting-reactions.service';
import { MeetingCleanupCronService } from './services/meeting-cleanup-cron.service';
import { MeetingRecurrenceCronService } from './services/meeting-recurrence-cron.service';
import { OrgMeetPolicyService } from './services/org-meet-policy.service';
import { PersonalMeetOrgService } from './services/personal-meet-org.service';
import { TaskioIdentityService } from './services/taskio-identity.service';
import { MeetingIdentityService } from './services/meeting-identity.service';
import { TaskioMeetService } from './services/taskio-meet.service';
import { MeetingMomJobService } from './services/meeting-mom-job.service';
import { MeetingTranscriptionService } from './services/meeting-transcription.service';
import { MeetingMetricsService } from './services/meeting-metrics.service';
import { MeetingBreakoutService } from './services/meeting-breakout.service';
import { MeetingPollsService } from './services/meeting-polls.service';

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
          MeetingBan,
          MeetingTranscriptSegment,
          MeetingMinutes,
          MeetingBreakoutSession,
          MeetingBreakoutAssignment,
          MeetingPoll,
          MeetingPollVote,
          MeetingQuestion,
          MeetingQuestionVote,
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
      MeetingBan,
      MeetingTranscriptSegment,
      MeetingMinutes,
      MeetingBreakoutSession,
      MeetingBreakoutAssignment,
      MeetingPoll,
      MeetingPollVote,
      MeetingQuestion,
      MeetingQuestionVote,
    ]),
  ],
  controllers: [
    MeetingSvcController,
    MeetingHttpController,
    MeetingMetricsController,
  ],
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
    MeetingHostService,
    MeetingScreenShareService,
    MeetingBanService,
    MeetingCohostService,
    MeetingReactionsService,
    OrgMeetPolicyService,
    PersonalMeetOrgService,
    TaskioIdentityService,
    MeetingIdentityService,
    TaskioMeetService,
    MeetingMomJobService,
    MeetingTranscriptionService,
    MeetingMetricsService,
    MeetingBreakoutService,
    MeetingPollsService,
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
