import {
  Body,
  Controller,
  ForbiddenException,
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
import { SkipThrottle } from '@nestjs/throttler';
import { firstValueFrom, catchError, throwError, timeout } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { validate as validateUuid } from 'uuid';
import { AgentJwtGuard } from '../../auth/agent-jwt.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ActivityBatchDto, HeartbeatDto } from './dto';

const AGENT_SVC_TIMEOUT_MS = 15_000;

@ApiTags('Agent')
@ApiBearerAuth('access-token')
/** Heartbeats + activity batches exceed global IP limits; JWT identifies the agent user. */
@SkipThrottle()
@Controller({ path: 'agent', version: '1' })
@UseGuards(AgentJwtGuard)
export class AgentController {
  constructor(
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  /** Agent routes require a non-empty org claim; otherwise agent-svc hits UUID columns with '' and Postgres throws 22P02. */
  private requireOrgId(user: IAuthUser): string {
    const raw = user.orgId?.trim() ?? '';
    if (!raw || !validateUuid(raw)) {
      throw new ForbiddenException({
        code: 'MISSING_ORG_CONTEXT',
        message:
          'Access token has no valid organization. Ensure the user belongs to an organization and re-login.',
      });
    }
    return raw;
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
        orgId: this.requireOrgId(user),
        ...body,
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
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
        orgId: this.requireOrgId(user),
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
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
        orgId: this.requireOrgId(user),
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('activity/batch')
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
        orgId: this.requireOrgId(user),
        ...dto,
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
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
        orgId: this.requireOrgId(user),
        currentApp: dto.currentApp,
        activityType: dto.activityType,
        workSessionId: dto.workSessionId,
        activeTabUrl: dto.activeTabUrl,
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
