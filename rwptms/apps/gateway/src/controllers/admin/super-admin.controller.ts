import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBadRequestResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, Roles, RolesGuard } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { AdminPaginatedResponseDto, AdminSuccessResponseDto } from './dto';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

@ApiTags('Super Admin')
@ApiBearerAuth('access-token')
@ApiExtraModels(AdminSuccessResponseDto, AdminPaginatedResponseDto)
@ApiBadRequestResponse({ type: ApiErrorEnvelopeDto })
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'super-admin', version: '1' })
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class SuperAdminController {
  constructor(
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('orgs')
  @ApiOperation({ summary: 'List all orgs' })
  @ApiResponse({
    status: 200,
    description: 'Paginated orgs',
    schema: { $ref: getSchemaPath(AdminPaginatedResponseDto) },
  })
  async listOrgs(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.LIST_ORGS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch('orgs/:orgId/plan')
  @ApiOperation({ summary: 'Update org plan' })
  @ApiResponse({ status: 200, description: 'Updated', type: AdminSuccessResponseDto })
  async updateOrgPlan(
    @CurrentUser() user: IAuthUser,
    @Param('orgId') targetOrgId: string,
    @Body() body: { plan?: string; maxUsers?: number },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.UPDATE_ORG_PLAN, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        targetOrgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('stats')
  @ApiOperation({ summary: 'System stats' })
  @ApiResponse({ status: 200, description: 'System stats', type: AdminSuccessResponseDto })
  async systemStats(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.SYSTEM_STATS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('agent-versions')
  @ApiOperation({ summary: 'Publish agent version' })
  @ApiResponse({ status: 200, description: 'Published', type: AdminSuccessResponseDto })
  async publishAgentVersion(
    @CurrentUser() user: IAuthUser,
    @Body() body: { version: string; releaseNotes?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.PUBLISH_AGENT_VERSION, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  /**
   * Replays daily productivity aggregation for all org members (same as the 23:50 cron)
   * for a past calendar day or up to 14 consecutive days. Use when production has activity
   * data but `productivity_reports` is empty; run repeatedly for longer history.
   */
  @Post('reports/backfill-daily')
  @ApiOperation({
    summary:
      'Backfill daily productivity rows (all users, optional org; single day or ≤14-day range)',
  })
  @ApiResponse({
    status: 200,
    description: 'Counts of succeeded vs failed user-day regenerations',
    type: AdminSuccessResponseDto,
  })
  async backfillDailyReports(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: {
      /** Single day (preferred) — YYYY-MM-DD */
      date?: string;
      /** Inclusive range; max 14 days; ignored if `date` is set */
      startDate?: string;
      endDate?: string;
      /** Limit to one organization */
      orgId?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.BACKFILL_DAILY_REPORTS, {
        userId: user.userId,
        orgId: user.orgId,
        role: user.role,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
