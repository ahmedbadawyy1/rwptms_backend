import {
  Body,
  Controller,
  Get,
  Inject,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { AgentJwtGuard } from '../../auth/agent-jwt.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ActivityBatchDto, HeartbeatDto } from './dto';

@ApiTags('Agent')
@ApiBearerAuth('access-token')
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

  @Post('session/sync')
  @ApiOperation({ summary: 'Reconcile agent state with server session' })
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

  @Post('activity/heartbeat')
  @ApiOperation({ summary: '30-second live status ping' })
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
}
