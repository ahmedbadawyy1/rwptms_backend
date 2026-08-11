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
  ApiBadRequestResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { firstValueFrom, catchError, throwError, timeout } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser, RequiresFeature, EntitlementGuard, FeatureKey } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { validate as validateUuid } from 'uuid';
import { AgentJwtGuard } from '../../auth/agent-jwt.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import {
  ActivityBatchDto,
  AgentActivityBatchResponseDto,
  AgentConfigResponseDto,
  AgentHeartbeatResponseDto,
  AgentPresenceOfflineResponseDto,
  AgentRegisterDto,
  AgentRegisterResponseDto,
  AgentSessionSyncResponseDto,
  HeartbeatDto,
} from './dto';
import { ApiEntitlementForbiddenResponse } from '../../common/swagger/api-error.decorators';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';

const AGENT_SVC_TIMEOUT_MS = 15_000;

@ApiTags('Agent')
@ApiBearerAuth('access-token')
@ApiBadRequestResponse()
@ApiUnauthorizedResponse()
@ApiEntitlementForbiddenResponse()
@ApiNotFoundResponse()
/** Heartbeats + activity batches exceed global IP limits; JWT identifies the agent user. */
@SkipThrottle()
@Controller({ path: 'agent', version: '1' })
@UseGuards(AgentJwtGuard, EntitlementGuard)
@RequiresFeature(FeatureKey.MONITOR_AGENT)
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
  @ApiResponse({
    status: 200,
    description: 'Registered',
    type: AgentRegisterResponseDto,
  })
  async register(
    @CurrentUser() user: IAuthUser,
    @Body() body: AgentRegisterDto,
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
  @ApiResponse({ status: 200, description: 'Config', type: AgentConfigResponseDto })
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
  @ApiResponse({
    status: 200,
    description: 'Session state',
    type: AgentSessionSyncResponseDto,
  })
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
  @ApiResponse({
    status: 200,
    description: 'Processed',
    type: AgentActivityBatchResponseDto,
  })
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
  @ApiResponse({ status: 200, description: 'OK', type: AgentHeartbeatResponseDto })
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

  @Post('presence/offline')
  @ApiOperation({
    summary: 'Mark desktop agent as stopped',
    description:
      'Clears live presence so the dashboard shows Agent stopped. Call on quit, logout, or runtime shutdown.',
  })
  @ApiResponse({
    status: 200,
    description: 'OK',
    type: AgentPresenceOfflineResponseDto,
  })
  async presenceOffline(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.agentClient.send(NATS_PATTERNS.AGENT.PRESENCE_OFFLINE, {
        userId: user.userId,
        orgId: this.requireOrgId(user),
      }).pipe(
        timeout(AGENT_SVC_TIMEOUT_MS),
        catchError((err) => throwError(() => err)),
      ),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
