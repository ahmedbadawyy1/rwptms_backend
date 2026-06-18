import { Module } from '@nestjs/common';
import { GatewayController } from './gateway.controller';
import { GatewayService } from './gateway.service';
import { NatsClientsModule } from './nats-clients.module';
import { AuthController } from './controllers/auth/auth.controller';
import { UserController } from './controllers/user/user.controller';
import { ProjectController } from './controllers/project/project.controller';
import { TaskController } from './controllers/task/task.controller';
import { TimeController } from './controllers/time/time.controller';
import { AgentController } from './controllers/agent/agent.controller';
import { ActivityController } from './controllers/activity/activity.controller';
import { AppClassificationsController } from './controllers/app-classifications/app-classifications.controller';
import { ScreenshotController } from './controllers/screenshot/screenshot.controller';
import { ScreenshotUploadService } from './controllers/screenshot/screenshot-upload.service';
import { TaskAttachmentStorageService } from './controllers/task/task-attachment-storage.service';
import { AvatarStorageService } from './controllers/user/avatar-storage.service';
import { ReportController } from './controllers/report/report.controller';
import { NotificationController } from './controllers/notification/notification.controller';
import { AdminController } from './controllers/admin/admin.controller';
import { SuperAdminController } from './controllers/admin/super-admin.controller';
import { MonitoringController } from './controllers/monitoring/monitoring.controller';
import { DashboardController } from './controllers/dashboard/dashboard.controller';
import { ChannelController } from './controllers/comm/channel.controller';
import { MessageController } from './controllers/comm/message.controller';
import { VoiceController } from './controllers/comm/voice.controller';
import { NotionPageController } from './controllers/notion/page.controller';
import {
  NotionBlockController,
  NotionAssetController,
} from './controllers/notion/block.controller';
import { NotionShareController } from './controllers/notion/share.controller';
import { NotionCollaboratorController } from './controllers/notion/collaborator.controller';
import { NotionCommentController } from './controllers/notion/comment.controller';
import { NotionPublicPageController } from './controllers/notion/public-page.controller';
import { MeetingController } from './controllers/meeting/meeting.controller';
import { PublicMeetingController } from './controllers/meeting/public-meeting.controller';
import { NotionOrgResolver } from './controllers/notion/notion-org.resolver';
import { NotionImageStorageService } from './controllers/notion/notion-image-storage.service';

@Module({
  imports: [NatsClientsModule],
  controllers: [
    GatewayController,
    AuthController,
    UserController,
    ProjectController,
    TaskController,
    TimeController,
    AgentController,
    ActivityController,
    AppClassificationsController,
    ScreenshotController,
    ReportController,
    NotificationController,
    AdminController,
    SuperAdminController,
    MonitoringController,
    DashboardController,
    ChannelController,
    MessageController,
    VoiceController,
    NotionPageController,
    NotionBlockController,
    NotionAssetController,
    NotionShareController,
    NotionCollaboratorController,
    NotionCommentController,
    NotionPublicPageController,
    MeetingController,
    PublicMeetingController,
  ],
  providers: [
    GatewayService,
    ScreenshotUploadService,
    TaskAttachmentStorageService,
    AvatarStorageService,
    NotionOrgResolver,
    NotionImageStorageService,
  ],
})
export class GatewayModule {}
