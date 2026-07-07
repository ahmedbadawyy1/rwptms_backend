import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';

@ApiTags('Views')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller({ path: 'views', version: '1' })
export class ViewsController {
  constructor(@Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get()
  @ApiOperation({ summary: 'List saved views for current user' })
  async list(
    @CurrentUser() user: IAuthUser,
    @Query('entityType') entityType: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_SAVED_VIEWS, {
        orgId: user.orgId,
        userId: user.userId,
        entityType,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post()
  @ApiOperation({ summary: 'Create saved view' })
  async create(
    @CurrentUser() user: IAuthUser,
    @Body()
    body: {
      name: string;
      entityType: string;
      filterJson: Record<string, unknown>;
      isShared?: boolean;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.CREATE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Update saved view' })
  async update(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      filterJson?: Record<string, unknown>;
      isShared?: boolean;
    },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UPDATE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        viewId: id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete saved view' })
  async remove(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.DELETE_SAVED_VIEW, {
        orgId: user.orgId,
        userId: user.userId,
        viewId: id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}

@ApiTags('Dashboards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller({ path: 'dashboards', version: '1' })
export class DashboardsController {
  constructor(@Inject('REPORT_SERVICE') private readonly reportClient: ClientProxy) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Get('widgets')
  @ApiOperation({ summary: 'Get dashboard widget layout for current user' })
  async getWidgets(@CurrentUser() user: IAuthUser, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.LIST_DASHBOARD_WIDGETS, {
        orgId: user.orgId,
        userId: user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put('widgets')
  @ApiOperation({ summary: 'Replace dashboard widget layout' })
  async upsertWidgets(
    @CurrentUser() user: IAuthUser,
    @Body() body: { layout: unknown[] },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.reportClient.send(NATS_PATTERNS.REPORT.UPSERT_DASHBOARD_WIDGETS, {
        orgId: user.orgId,
        userId: user.userId,
        layout: body.layout ?? [],
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
