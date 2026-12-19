import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { GatewayController } from './gateway.controller';
import { GatewayService } from './gateway.service';
import { NatsClientsModule } from './nats-clients.module';
import { AuthController } from './controllers/auth/auth.controller';
import { UserController } from './controllers/user/user.controller';
import { ProjectController } from './controllers/project/project.controller';
import { TaskController } from './controllers/task/task.controller';
import { TimeController } from './controllers/time/time.controller';
import { TimesheetHttpController } from './controllers/time/timesheet.controller';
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
import { MeetingFeaturesController } from './controllers/meeting/meeting-features.controller';
import { PublicMeetingController } from './controllers/meeting/public-meeting.controller';
import { MeetAdminController } from './controllers/meeting/meet-admin.controller';
import { MeetAuthController } from './controllers/meeting/meet-auth.controller';
import { MeetController } from './controllers/meeting/meet.controller';
import { InternalMeetingController } from './controllers/meeting/internal-meeting.controller';
import { NotionOrgResolver } from './controllers/notion/notion-org.resolver';
import { NotionImageStorageService } from './controllers/notion/notion-image-storage.service';
import { BillingController } from './controllers/billing/billing.controller';
import { InsightsController } from './controllers/insights/insights.controller';
import { SearchController } from './controllers/search/search.controller';
import { ViewsController, DashboardsController } from './controllers/views/views.controller';
import { SearchIndexService } from './services/search-index.service';
import { PlanBuilderController } from './controllers/admin/plan-builder.controller';
import { GatewayEventsController } from './events/gateway-events.controller';
import {
  EntitlementGuard,
  TenantActiveGuard,
  PlatformRolesGuard,
  AuditInterceptor,
} from '@rwptms/shared';
import { PlatformAuthController } from './controllers/platform/platform-auth.controller';
import { PlatformTenantsController } from './controllers/platform/platform-tenants.controller';
import { PlatformPlanBuilderController } from './controllers/platform/platform-plan-builder.controller';
import { PlatformAdminController } from './controllers/platform/platform-admin.controller';
import { PlatformSupportController } from './controllers/platform/platform-support.controller';
import {
  PlatformAnalyticsController,
  PlatformCouponsController,
} from './controllers/platform/platform-coupons.controller';
import { SupportController } from './controllers/support/support.controller';
import { ComplianceController, EnterpriseController } from './controllers/compliance/compliance.controller';
import { ScimController } from './controllers/compliance/scim.controller';
import { PlatformComplianceController } from './controllers/platform/platform-compliance.controller';
import {
  IntegrationsController,
  OAuthController,
} from './controllers/integrations/integrations.controller';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { ApiKeyAuthGuard } from './auth/api-key-auth.guard';
import { WorkspaceOrApiKeyGuard } from './auth/workspace-or-api-key.guard';
import { OAuthScopeGuard } from './auth/oauth-scope.guard';
import { PlatformAuditInterceptor } from './common/interceptors/platform-audit.interceptor';
import { Reflector } from '@nestjs/core';
import { QuotaGuard } from '@rwptms/shared';

@Module({
  imports: [NatsClientsModule],
  controllers: [
    GatewayController,
    AuthController,
    UserController,
    ProjectController,
    TaskController,
    TimeController,
    TimesheetHttpController,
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
    MeetingFeaturesController,
    PublicMeetingController,
    MeetAdminController,
    MeetAuthController,
    MeetController,
    InternalMeetingController,
    BillingController,
    InsightsController,
    SearchController,
    ViewsController,
    DashboardsController,
    PlanBuilderController,
    GatewayEventsController,
    // Platform plane (new)
    PlatformAuthController,
    PlatformTenantsController,
    PlatformPlanBuilderController,
    PlatformAdminController,
    PlatformSupportController,
    PlatformCouponsController,
    PlatformAnalyticsController,
    SupportController,
    ComplianceController,
    EnterpriseController,
    ScimController,
    PlatformComplianceController,
    IntegrationsController,
    OAuthController,
  ],
  providers: [
    GatewayService,
    SearchIndexService,
    EntitlementGuard,
    QuotaGuard,
    TenantActiveGuard,
    ScreenshotUploadService,
    TaskAttachmentStorageService,
    AvatarStorageService,
    NotionOrgResolver,
    NotionImageStorageService,
    PlatformRolesGuard,
    JwtAuthGuard,
    ApiKeyAuthGuard,
    WorkspaceOrApiKeyGuard,
    OAuthScopeGuard,
    Reflector,
    {
      provide: APP_INTERCEPTOR,
      useClass: PlatformAuditInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class GatewayModule {}
