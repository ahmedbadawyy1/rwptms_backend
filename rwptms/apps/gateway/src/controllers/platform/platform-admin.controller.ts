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
  UseInterceptors,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import {
  NATS_PATTERNS,
  CurrentPlatformUser,
  PlatformRoles,
  PlatformRolesGuard,
  PlatformOperatorRole,
} from '@rwptms/shared';
import type { IPlatformRequestUser } from '@rwptms/shared';
import { IsOptional, IsString } from 'class-validator';
import { Transform } from 'class-transformer';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { wrapResponse } from '../../common/helpers/response.helper';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import { PlatformAuditInterceptor, AuditPlatformAction } from '../../common/interceptors/platform-audit.interceptor';
import { PublishAgentVersionDto, BackfillDailyReportsDto } from '../billing/dto';

class AuditEventsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  operatorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  targetOrgId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  action?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  startDate?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  endDate?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  page?: number;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Transform(({ value }) => parseInt(value, 10))
  limit?: number;
}

class CreateOperatorDto {
  @IsString() email!: string;
  @IsString() password!: string;
  @IsString() firstName!: string;
  @IsString() lastName!: string;
  @IsOptional() @IsString() role?: PlatformOperatorRole;
}

@ApiTags('Platform — Admin')
@ApiBearerAuth('access-token')
@Controller({ path: 'platform', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@UseInterceptors(PlatformAuditInterceptor)
export class PlatformAdminController {
  constructor(
    @Inject('PLATFORM_SERVICE') private readonly platformClient: ClientProxy,
    @Inject('ADMIN_SERVICE') private readonly adminClient: ClientProxy,
    @Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy,
  ) {}

  @Get('stats')
  @ApiOperation({ summary: 'Platform system stats' })
  @ApiOkResponse({ description: 'Aggregate org/user counts and gateway uptime.' })
  async systemStats(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.SYSTEM_STATS, {
        userId: operator.operatorId,
        orgId: null,
        role: 'platform_admin',
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('audit-events')
  @ApiOperation({ summary: 'List platform audit events' })
  @ApiQuery({ name: 'operatorId', required: false })
  @ApiQuery({ name: 'targetOrgId', required: false })
  @ApiQuery({ name: 'action', required: false })
  @ApiQuery({ name: 'startDate', required: false })
  @ApiQuery({ name: 'endDate', required: false })
  @ApiQuery({ name: 'page', required: false })
  @ApiQuery({ name: 'limit', required: false })
  @ApiOkResponse({ description: 'Paginated audit events.' })
  async listAuditEvents(
    @Query() query: AuditEventsQueryDto,
    @Req() req: { requestId?: string },
  ) {
    const { page, limit, ...filters } = query;
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.LIST_AUDIT_EVENTS, {
        filters,
        page,
        limit,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('operators')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'List all platform operators' })
  @ApiOkResponse({ description: 'List of platform operators.' })
  async listOperators(@Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.LIST_OPERATORS, {}),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('operators')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('operator.create')
  @ApiOperation({ summary: 'Create a new platform operator' })
  @ApiBody({ type: CreateOperatorDto })
  @ApiOkResponse({ description: 'Operator created.' })
  async createOperator(@Body() body: CreateOperatorDto, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.CREATE_OPERATOR, {
        ...body,
        role: body.role ?? PlatformOperatorRole.PLATFORM_SUPPORT,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('operators/:operatorId/status')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('operator.status.update')
  @ApiOperation({ summary: 'Suspend or reactivate a platform operator' })
  @ApiParam({ name: 'operatorId' })
  @ApiOkResponse({ description: 'Status updated.' })
  async updateOperatorStatus(
    @Param('operatorId') operatorId: string,
    @Body() body: { status: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.platformClient.send(NATS_PATTERNS.PLATFORM.UPDATE_OPERATOR_STATUS, {
        operatorId,
        status: body.status,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('agent-versions')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @AuditPlatformAction('agent.version.publish')
  @ApiOperation({ summary: 'Publish a new desktop agent version' })
  @ApiBody({ type: PublishAgentVersionDto })
  @ApiOkResponse({ description: 'Agent version published.' })
  async publishAgentVersion(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Body() body: PublishAgentVersionDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.adminClient.send(NATS_PATTERNS.ADMIN.PUBLISH_AGENT_VERSION, {
        userId: operator.operatorId,
        orgId: null,
        role: 'platform_admin',
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('reports/backfill-daily')
  @PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN)
  @ApiOperation({ summary: 'Backfill daily productivity reports' })
  @ApiBody({ type: BackfillDailyReportsDto })
  @ApiOkResponse({ description: 'Backfill queued.' })
  async backfillDailyReports(
    @CurrentPlatformUser() operator: IPlatformRequestUser,
    @Body() body: BackfillDailyReportsDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.BACKFILL_DAILY_REPORTS, {
        userId: operator.operatorId,
        orgId: null,
        role: 'platform_admin',
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
