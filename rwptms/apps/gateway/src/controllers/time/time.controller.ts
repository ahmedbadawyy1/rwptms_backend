import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Logger,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { HTTP_STATUS_MAP } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { StartBreakDto, CorrectSessionDto } from './dto';

@ApiTags('Time')
@ApiBearerAuth('access-token')
@Controller({ path: 'time', version: '1' })
@UseGuards(JwtAuthGuard)
export class TimeController {
  private readonly logger = new Logger(TimeController.name);

  constructor(
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  private normalizeTimeError(err: unknown): { code: string; message: string; status: number } {
    const anyErr = err as Record<string, unknown>;
    const payload = anyErr?.response ?? anyErr?.error ?? anyErr?.data ?? anyErr;
    const body = typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>) : null;
    if (body && typeof body.code === 'string' && typeof body.message === 'string') {
      const status = HTTP_STATUS_MAP[body.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
      return { code: body.code, message: body.message, status };
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.startsWith('{')) {
      try {
        const parsed = JSON.parse(msg) as Record<string, unknown>;
        if (typeof parsed.code === 'string' && typeof parsed.message === 'string') {
          const status = HTTP_STATUS_MAP[parsed.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
          return { code: parsed.code, message: parsed.message, status };
        }
      } catch {
        // ignore
      }
    }
    return {
      code: 'SERVICE_UNAVAILABLE',
      message: 'Time service unavailable. Ensure time-svc is running and NATS is reachable.',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    };
  }

  @Post('checkin')
  @ApiOperation({ summary: 'Check in (start work session)' })
  @ApiResponse({ status: 200, description: 'Session started' })
  async checkin(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.CHECKIN, {
          userId: user.userId,
          orgId: user.orgId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time checkin failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Post('checkout')
  @ApiOperation({ summary: 'Check out (end work session)' })
  @ApiResponse({ status: 200, description: 'Session ended' })
  async checkout(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.CHECKOUT, {
          userId: user.userId,
          orgId: user.orgId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time checkout failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Post('break/start')
  @ApiOperation({ summary: 'Start break' })
  @ApiResponse({ status: 200, description: 'Break started' })
  async breakStart(
    @CurrentUser() user: IAuthUser,
    @Body() dto: StartBreakDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.BREAK_START, {
        userId: user.userId,
        orgId: user.orgId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('break/end')
  @ApiOperation({ summary: 'End break' })
  @ApiResponse({ status: 200, description: 'Break ended' })
  async breakEnd(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.BREAK_END, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('task-timer/start')
  @ApiOperation({ summary: 'Start task timer' })
  @ApiResponse({ status: 200, description: 'Timer started' })
  async startTaskTimer(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.START_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
        taskId: body.taskId,
        notes: body.notes ?? null,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('task-timer/pause')
  @ApiOperation({ summary: 'Pause task timer' })
  @ApiResponse({ status: 200, description: 'Timer paused' })
  async pauseTaskTimer(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('task-timer/resume')
  @ApiOperation({ summary: 'Resume task timer' })
  @ApiResponse({ status: 200, description: 'Timer resumed' })
  async resumeTaskTimer(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.RESUME_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('task-timer/stop')
  @ApiOperation({ summary: 'Stop task timer' })
  @ApiResponse({ status: 200, description: 'Timer stopped' })
  async stopTaskTimer(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId?: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.STOP_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
        taskId: body?.taskId ?? '',
        notes: body?.notes ?? null,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('session/validate')
  @ApiOperation({ summary: 'Validate current session' })
  @ApiResponse({ status: 200, description: 'Session state' })
  async validateSession(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.VALIDATE_SESSION, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('session/correct')
  @ApiOperation({ summary: 'Correct session (manager)' })
  @ApiResponse({ status: 200, description: 'Corrected' })
  async correctSession(
    @CurrentUser() user: IAuthUser,
    @Body() dto: CorrectSessionDto,
    @Query('sessionId') sessionId: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CORRECT_SESSION, {
        userId: user.userId,
        orgId: user.orgId,
        sessionId,
        ...dto,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('timeline')
  @ApiOperation({ summary: 'Get timeline' })
  @ApiResponse({ status: 200, description: 'Work session timeline' })
  async getTimeline(
    @CurrentUser() user: IAuthUser,
    @Query() query: { startDate?: string; endDate?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_TIMELINE, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('sessions')
  @ApiOperation({ summary: 'Get sessions' })
  @ApiResponse({ status: 200, description: 'Sessions list' })
  async getSessions(
    @CurrentUser() user: IAuthUser,
    @Query() query: { startDate?: string; endDate?: string; userId?: string; page?: string; limit?: string },
    @Req() req: { requestId?: string },
  ) {
    const payload: Record<string, unknown> = {
      userId: query.userId ?? user.userId,
      orgId: user.orgId,
      from: query.startDate || undefined,
      to: query.endDate || undefined,
      page: query.page != null ? Number(query.page) : undefined,
      limit: query.limit != null ? Number(query.limit) : undefined,
    };
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_SESSIONS, payload),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
