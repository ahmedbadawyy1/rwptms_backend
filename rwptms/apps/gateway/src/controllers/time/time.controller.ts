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
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { HTTP_STATUS_MAP, type IPaginationMeta } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import { UserRole } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { StartBreakDto, CorrectSessionDto, CheckinDto } from './dto';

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

  private normalizeTimeError(err: unknown): {
    code: string;
    message: string;
    status: number;
  } {
    const anyErr = err as Record<string, unknown>;
    const candidates = [
      anyErr?.response,
      anyErr?.error,
      anyErr?.data,
      anyErr,
      (anyErr?.error as Record<string, unknown>)?.error,
      (anyErr?.error as Record<string, unknown>)?.response,
    ];
    for (const payload of candidates) {
      const body =
        typeof payload === 'object' && payload !== null
          ? (payload as Record<string, unknown>)
          : null;
      if (
        body &&
        typeof body.code === 'string' &&
        typeof body.message === 'string'
      ) {
        const status =
          HTTP_STATUS_MAP[body.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
        return { code: body.code, message: body.message, status };
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    if (typeof msg === 'string' && msg.startsWith('{')) {
      try {
        const parsed = JSON.parse(msg) as Record<string, unknown>;
        if (
          typeof parsed.code === 'string' &&
          typeof parsed.message === 'string'
        ) {
          const status =
            HTTP_STATUS_MAP[parsed.code] ?? HttpStatus.INTERNAL_SERVER_ERROR;
          return { code: parsed.code, message: parsed.message, status };
        }
      } catch {
        // ignore
      }
    }
    if (err instanceof Error && err.message) {
      return {
        code: 'SERVICE_UNAVAILABLE',
        message: err.message,
        status: HttpStatus.SERVICE_UNAVAILABLE,
      };
    }
    return {
      code: 'SERVICE_UNAVAILABLE',
      message:
        'Time service unavailable. Ensure time-svc is running and NATS is reachable.',
      status: HttpStatus.SERVICE_UNAVAILABLE,
    };
  }

  @Post('checkin')
  @ApiOperation({ summary: 'Check in (start work session)' })
  @ApiResponse({ status: 200, description: 'Session started' })
  async checkin(
    @CurrentUser() user: IAuthUser,
    @Body() body: CheckinDto | undefined,
    @Req() req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.CHECKIN, {
          userId: user.userId,
          orgId: user.orgId,
          timezone: body?.timezone?.trim(),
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

  @Post('task/:taskId/start')
  @ApiOperation({ summary: 'Start task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer started' })
  async startTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Body() body: { notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.startTaskTimer(user, taskId, body?.notes ?? null, req);
  }

  @Post('task-timer/start')
  @ApiOperation({ summary: 'Start task timer (taskId in body)' })
  @ApiResponse({ status: 200, description: 'Timer started' })
  async startTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.startTaskTimer(user, body.taskId, body.notes ?? null, req);
  }

  private async startTaskTimer(
    user: IAuthUser,
    taskId: string,
    notes: string | null,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.START_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
          notes,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/start failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Post('task/:taskId/pause')
  @ApiOperation({ summary: 'Pause task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer paused' })
  async pauseTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.pauseTaskTimer(user, taskId, req);
  }

  @Post('task-timer/pause')
  @ApiOperation({ summary: 'Pause task timer (taskId in body)' })
  @ApiResponse({ status: 200, description: 'Timer paused' })
  async pauseTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.pauseTaskTimer(user, body.taskId, req);
  }

  private async pauseTaskTimer(
    user: IAuthUser,
    taskId: string,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/pause failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Post('task/:taskId/resume')
  @ApiOperation({ summary: 'Resume task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer resumed' })
  async resumeTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Req() req: { requestId?: string },
  ) {
    return this.resumeTaskTimer(user, taskId, req);
  }

  @Post('task-timer/resume')
  @ApiOperation({ summary: 'Resume task timer (taskId in body)' })
  @ApiResponse({ status: 200, description: 'Timer resumed' })
  async resumeTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId: string },
    @Req() req: { requestId?: string },
  ) {
    if (!body?.taskId) {
      throw new HttpException(
        { code: 'VALIDATION_ERROR', message: 'taskId is required in body' },
        HttpStatus.BAD_REQUEST,
      );
    }
    return this.resumeTaskTimer(user, body.taskId, req);
  }

  private async resumeTaskTimer(
    user: IAuthUser,
    taskId: string,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.RESUME_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/resume failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Post('task/:taskId/stop')
  @ApiOperation({ summary: 'Stop task timer (taskId in path)' })
  @ApiResponse({ status: 200, description: 'Timer stopped' })
  async stopTaskTimerByPath(
    @CurrentUser() user: IAuthUser,
    @Param('taskId') taskId: string,
    @Body() body: { notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.stopTaskTimer(user, taskId, body?.notes ?? null, req);
  }

  @Post('task-timer/stop')
  @ApiOperation({ summary: 'Stop task timer (taskId in body)' })
  @ApiResponse({ status: 200, description: 'Timer stopped' })
  async stopTaskTimerByBody(
    @CurrentUser() user: IAuthUser,
    @Body() body: { taskId?: string; notes?: string },
    @Req() req: { requestId?: string },
  ) {
    return this.stopTaskTimer(
      user,
      body?.taskId ?? '',
      body?.notes ?? null,
      req,
    );
  }

  private async stopTaskTimer(
    user: IAuthUser,
    taskId: string,
    notes: string | null,
    req: { requestId?: string },
  ) {
    try {
      const data = await firstValueFrom(
        this.timeClient.send(NATS_PATTERNS.TIME.STOP_TASK_TIMER, {
          userId: user.userId,
          orgId: user.orgId ?? '',
          taskId,
          notes,
        }),
      );
      return wrapResponse(data, undefined, this.reqId(req));
    } catch (err) {
      const { code, message, status } = this.normalizeTimeError(err);
      this.logger.warn(`Time task-timer/stop failed: ${code} - ${message}`);
      throw new HttpException({ code, message }, status);
    }
  }

  @Get('summary/today')
  @ApiOperation({
    summary: 'Today summary (total/active/idle hours, productivity)',
  })
  @ApiResponse({ status: 200, description: 'Today summary' })
  async getSummaryToday(
    @CurrentUser() user: IAuthUser,
    @Query('timezone') timezone: string | undefined,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.SUMMARY_TODAY, {
        userId: user.userId,
        orgId: user.orgId ?? '',
        timezone: timezone ?? 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('breaks')
  @ApiOperation({ summary: 'Break history for day or date range' })
  @ApiResponse({ status: 200, description: 'Breaks list with meta' })
  async getBreaks(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      date?: string;
      startDate?: string;
      endDate?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const payload: Record<string, unknown> = {
      userId: user.userId,
      orgId: user.orgId ?? '',
      date: query.date || undefined,
      startDate: query.startDate || undefined,
      endDate: query.endDate || undefined,
      page: query.page != null ? Number(query.page) : undefined,
      limit: query.limit != null ? Number(query.limit) : undefined,
    };
    const result = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_BREAKS, payload),
    );
    const meta: IPaginationMeta = {
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: Math.ceil(result.total / result.limit),
      hasNext: result.page < Math.ceil(result.total / result.limit),
      hasPrev: result.page > 1,
    };
    return wrapResponse(result.data, meta, this.reqId(req));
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
  @ApiOperation({ summary: 'Get timeline for a work session' })
  @ApiResponse({
    status: 200,
    description: 'workSession + items (work_session, break, task_session)',
  })
  async getTimeline(
    @CurrentUser() user: IAuthUser,
    @Query() query: { workSessionId?: string; date?: string; timezone?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_TIMELINE, {
        userId: user.userId,
        orgId: user.orgId ?? '',
        workSessionId: query.workSessionId,
        date: query.date,
        timezone: query.timezone?.trim() || 'UTC',
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Get('sessions')
  @ApiOperation({
    summary: 'Get sessions (paginated, supports multiple sessions per day)',
  })
  @ApiResponse({ status: 200, description: 'Sessions list with meta' })
  async getSessions(
    @CurrentUser() user: IAuthUser,
    @Query()
    query: {
      startDate?: string;
      endDate?: string;
      userId?: string;
      timezone?: string;
      page?: string;
      limit?: string;
    },
    @Req() req: { requestId?: string },
  ) {
    const canQueryOtherUsers = [UserRole.MANAGER, UserRole.ORG_ADMIN, UserRole.SUPER_ADMIN].includes(user.role);
    const requestedUserId = query.userId?.trim();
    const targetUserId = canQueryOtherUsers ? (requestedUserId || user.userId) : user.userId;
    const payload: Record<string, unknown> = {
      userId: targetUserId,
      orgId: user.orgId,
      from: query.startDate || undefined,
      to: query.endDate || undefined,
      timezone: query.timezone?.trim() || 'UTC',
      page: query.page != null ? Number(query.page) : undefined,
      limit: query.limit != null ? Number(query.limit) : undefined,
    };
    const result = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_SESSIONS, payload),
    );
    const meta: IPaginationMeta = {
      total: result.total,
      page: result.page,
      limit: result.limit,
      totalPages: Math.ceil(result.total / result.limit),
      hasNext: result.page < Math.ceil(result.total / result.limit),
      hasPrev: result.page > 1,
    };
    return wrapResponse(result.data, meta, this.reqId(req));
  }
}
