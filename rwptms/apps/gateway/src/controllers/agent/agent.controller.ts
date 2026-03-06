import {
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { AgentJwtGuard } from '../../auth/agent-jwt.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ActivityBatchDto, HeartbeatDto } from './dto';

@ApiTags('agent')
@Controller({ path: 'agent', version: '1' })
@UseGuards(AgentJwtGuard)
export class AgentController {
  constructor(
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('register')
  @ApiOperation({ summary: 'Register agent installation' })
  @ApiResponse({ status: 200, description: 'Registered' })
  async register(
    @CurrentUser() user: IAuthUser,
    @Body() body: { hostname?: string; agentVersion?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.REGISTER, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('config')
  @ApiOperation({ summary: 'Get agent config' })
  @ApiResponse({ status: 200, description: 'Config' })
  async getConfig(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_CONFIG, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('session/sync')
  @ApiOperation({ summary: 'Sync session state' })
  @ApiResponse({ status: 200, description: 'Session state' })
  async sessionSync(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.SESSION_SYNC, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('activity/batch')
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @ApiOperation({ summary: 'Submit activity batch' })
  @ApiResponse({ status: 200, description: 'Processed' })
  async activityBatch(
    @CurrentUser() user: IAuthUser,
    @Body() dto: ActivityBatchDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.ACTIVITY_BATCH, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('heartbeat')
  @ApiOperation({ summary: 'Send heartbeat' })
  @ApiResponse({ status: 200, description: 'OK' })
  async heartbeat(
    @CurrentUser() user: IAuthUser,
    @Body() dto: HeartbeatDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.HEARTBEAT, {
        userId: user.userId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('activity')
  @ApiOperation({ summary: 'List activity' })
  @ApiResponse({ status: 200, description: 'Paginated activity' })
  async listActivity(
    @CurrentUser() user: IAuthUser,
    @Query() query: { page?: number; limit?: number; userId?: string; startDate?: string; endDate?: string; appName?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('activity/today')
  @ApiOperation({ summary: 'Get today activity' })
  @ApiResponse({ status: 200, description: 'Today activity' })
  async getTodayActivity(
    @CurrentUser() user: IAuthUser,
    @Query('userId') targetUserId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_TODAY_ACTIVITY, {
        userId: user.userId,
        orgId: user.orgId,
        targetUserId: targetUserId || user.userId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('activity/app-usage')
  @ApiOperation({ summary: 'Get app usage' })
  @ApiResponse({ status: 200, description: 'App usage summary' })
  async getAppUsage(
    @CurrentUser() user: IAuthUser,
    @Query() query: { userId?: string; startDate?: string; endDate?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.GET_APP_USAGE, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('classifications')
  @ApiOperation({ summary: 'List classifications' })
  @ApiResponse({ status: 200, description: 'Classification rules' })
  async listClassifications(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.LIST_CLASSIFICATIONS, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('classifications')
  @ApiOperation({ summary: 'Create classification' })
  @ApiResponse({ status: 200, description: 'Created' })
  async createClassification(
    @CurrentUser() user: IAuthUser,
    @Body() body: { appName?: string; pattern?: string; category?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.CREATE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Put('classifications/:id')
  @ApiOperation({ summary: 'Update classification' })
  @ApiResponse({ status: 200, description: 'Updated' })
  async updateClassification(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: { appName?: string; pattern?: string; category?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.UPDATE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        id,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Delete('classifications/:id')
  @ApiOperation({ summary: 'Delete classification' })
  @ApiResponse({ status: 200, description: 'Deleted' })
  async deleteClassification(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.DELETE_CLASSIFICATION, {
        userId: user.userId,
        orgId: user.orgId,
        id,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
