import {
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  NATS_PATTERNS,
  CurrentPlatformUser,
  PlatformRoles,
  PlatformOperatorRole,
} from '@rwptms/shared';
import type { IPlatformRequestUser } from '@rwptms/shared';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import { PlatformRolesGuard } from '../../auth/platform-roles.guard';
import { PlatformAuditInterceptor, AuditPlatformAction } from '../../common/interceptors/platform-audit.interceptor';

type OrgSummary = {
  id: string;
  name: string;
  slug: string;
  isActive: boolean;
};

@ApiTags('Platform Compliance')
@Controller({ path: 'platform/compliance', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@UseInterceptors(PlatformAuditInterceptor)
@ApiBearerAuth('platform-access-token')
export class PlatformComplianceController {
  constructor(
    @Inject('COMPLIANCE_SERVICE') private readonly complianceClient: ClientProxy,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
  ) {}

  @Get('deletion-requests')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'List GDPR org deletion requests awaiting or past approval' })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: [
      'pending_approval',
      'in_progress',
      'completed',
      'failed',
      'queued',
      'processing',
      'approved',
    ],
  })
  @ApiOkResponse({ description: 'Paginated deletion request jobs.' })
  async listDeletionRequests(
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('status') status?: string,
    @Req() req?: { requestId?: string },
  ) {
    const billing = await firstValueFrom(
      this.complianceClient.send(NATS_PATTERNS.COMPLIANCE.LIST_DELETION_REQUESTS, {
        page: page ? parseInt(page, 10) : 1,
        limit: limit ? parseInt(limit, 10) : 50,
        status,
      }),
    );

    const items = (billing.items ?? []) as Array<{ orgId: string }>;
    const orgIds = [...new Set(items.map((row) => row.orgId))];
    const orgs =
      orgIds.length > 0
        ? ((await firstValueFrom(
            this.userClient.send(NATS_PATTERNS.USER.GET_ORGS_BY_IDS, {
              orgIds,
              callerService: 'gateway',
            }),
          )) as OrgSummary[])
        : [];
    const byId = new Map(orgs.map((org) => [org.id, org]));

    const enriched = {
      ...billing,
      items: items.map((row) => {
        const org = byId.get(row.orgId);
        return {
          ...row,
          orgName: org?.name ?? null,
          orgSlug: org?.slug ?? null,
          orgIsActive: org?.isActive ?? null,
        };
      }),
    };

    return wrapResponse(enriched, undefined, req?.requestId);
  }

  @Post('deletion-requests/:jobId/approve')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('compliance.delete_approved')
  @ApiOperation({ summary: 'Approve GDPR org deletion saga' })
  @ApiParam({ name: 'jobId', description: 'Compliance delete job id' })
  async approveDeletion(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Param('jobId') jobId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.complianceClient.send(NATS_PATTERNS.COMPLIANCE.APPROVE_DELETE, {
        jobId,
        operatorId: operator.operatorId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
