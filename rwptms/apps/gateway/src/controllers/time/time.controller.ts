import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { firstValueFrom } from 'rxjs';
import { ClientProxy } from '@nestjs/microservices';
import { NATS_PATTERNS } from '@rwptms/shared';
import { CurrentUser } from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { StartBreakDto, CorrectSessionDto } from './dto';

@ApiTags('time')
@Controller({ path: 'time', version: '1' })
@UseGuards(JwtAuthGuard)
export class TimeController {
  constructor(
    @Inject('TIME_SERVICE') private readonly timeClient: ClientProxy,
  ) {}

  private reqId(req: { requestId?: string }) {
    return req?.requestId;
  }

  @Post('checkin')
  @ApiOperation({ summary: 'Check in (start work session)' })
  @ApiResponse({ status: 200, description: 'Session started' })
  async checkin(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CHECKIN, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }

  @Post('checkout')
  @ApiOperation({ summary: 'Check out (end work session)' })
  @ApiResponse({ status: 200, description: 'Session ended' })
  async checkout(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.CHECKOUT, {
        userId: user.userId,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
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
    @Body() body: { taskId: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.START_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
        taskId: body.taskId,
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
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.STOP_TASK_TIMER, {
        userId: user.userId,
        orgId: user.orgId,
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
    @Query() query: { startDate?: string; endDate?: string; userId?: string },
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.timeClient.send(NATS_PATTERNS.TIME.GET_SESSIONS, {
        userId: user.userId,
        orgId: user.orgId,
        ...query,
      }),
    );
    return wrapResponse(data, undefined, this.reqId(req));
  }
}
