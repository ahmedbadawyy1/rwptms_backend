import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { EventPattern } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, IsNull, In, Brackets } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import { WorkSession, WorkSessionBreak, TaskSession } from './entities';
import type { BreakType } from './entities/work-session-break.entity';
import type { SessionStatus } from './entities/task-session.entity';
import { TimezoneService } from './services/timezone.service';
import { SessionMetricsService } from './services/session-metrics.service';

type CheckinPayload = {
  userId: string;
  orgId: string;
  timezone?: string;
  ipAddress?: string;
  agentVersion?: string;
};

type CheckoutPayload = { userId: string; orgId: string };

type BreakStartPayload = {
  userId: string;
  orgId: string;
  breakType?: BreakType;
};

type BreakEndPayload = { userId: string; orgId: string };

type TaskTimerPayload = {
  userId: string;
  orgId: string;
  taskId: string;
  notes?: string | null;
};

type ValidatePayload = { userId: string; orgId: string };

type CorrectPayload = {
  userId: string;
  orgId: string;
  workSessionId: string;
  role?: string;
  checkedInAt?: string;
  checkedOutAt?: string;
  reason?: string;
};

type GetTimelinePayload = {
  userId: string;
  orgId: string;
  workSessionId?: string;
  date?: string;
  timezone?: string;
};

@Controller()
export class TimeSvcController {
  private readonly logger = new Logger(TimeSvcController.name);

  constructor(
    @InjectRepository(WorkSession)
    private readonly sessionRepo: Repository<WorkSession>,
    @InjectRepository(WorkSessionBreak)
    private readonly breakRepo: Repository<WorkSessionBreak>,
    @InjectRepository(TaskSession)
    private readonly taskSessionRepo: Repository<TaskSession>,
    private readonly timezoneService: TimezoneService,
    private readonly sessionMetrics: SessionMetricsService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  /**
   * Overlay active/idle from activity_logs when present so managers see real
   * totals for open sessions and sessions where checkout saved zeros before batches landed.
   */
  private async enrichSessionsWithActivityMetrics(
    sessions: WorkSession[],
  ): Promise<void> {
    const ids = sessions.map((s) => s.id);
    if (ids.length === 0) return;
    try {
      const res = (await firstValueFrom(
        this.agentClient
          .send(NATS_PATTERNS.AGENT.GET_SESSION_METRICS_BULK, {
            workSessionIds: ids,
          })
          .pipe(
            timeout(15_000),
            catchError(() =>
              of({
                metrics: {} as Record<
                  string,
                  { activeSecs: number; idleSecs: number }
                >,
              }),
            ),
          ),
      )) as {
        metrics?: Record<string, { activeSecs: number; idleSecs: number }>;
      };
      const liveMap = res?.metrics ?? {};
      for (const s of sessions) {
        const live = liveMap[s.id];
        if (!live) continue;
        const liveTotal = (live.activeSecs ?? 0) + (live.idleSecs ?? 0);
        if (liveTotal > 0) {
          s.activeSecs = live.activeSecs;
          s.idleSecs = live.idleSecs;
          const den = live.activeSecs + live.idleSecs;
          s.productivityPct =
            den > 0
              ? String(Math.round((live.activeSecs / den) * 10000) / 100)
              : null;
        }
      }
    } catch {
      /* keep stored snapshot */
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKIN)
  async checkin(@Payload() payload: CheckinPayload) {
    try {
      const orgId = payload.orgId ?? '';
      const timezone = payload.timezone ?? 'UTC';
      const today = this.timezoneService.todayInTz(timezone);

      const openSession = await this.sessionRepo.findOne({
        where: {
          userId: payload.userId,
          status: In(['active', 'on_break']),
          checkedOutAt: IsNull(),
        },
        order: { checkedInAt: 'DESC' },
      });
      if (openSession) {
        throw new RpcException({
          code: 'ACTIVE_SESSION_EXISTS',
          message:
            'You already have an active work session. Check out before checking in again.',
        });
      }

      const session = await this.sessionRepo.save(
        this.sessionRepo.create({
          userId: payload.userId,
          organizationId: orgId,
          status: 'active',
          checkedInAt: new Date(),
          date: today,
          ipAddress: payload.ipAddress ?? null,
          agentVersion: payload.agentVersion ?? null,
        }),
      );

      this.emit('employee.checked_in', {
        userId: payload.userId,
        orgId: payload.orgId,
        sessionId: session.id,
      });
      return session;
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.error(
        `Checkin failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message:
          'Check-in failed. Ensure time-svc database (rwptms_time) is running and reachable.',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKOUT)
  async checkout(@Payload() payload: CheckoutPayload) {
    try {
      const orgId = payload.orgId ?? '';
      const qb = this.sessionRepo
        .createQueryBuilder('s')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.status IN (:...statuses)', {
          statuses: ['active', 'on_break'],
        })
        .orderBy('s.checkedInAt', 'DESC')
        .take(1);
      if (orgId) {
        qb.andWhere('s.organizationId = :orgId', { orgId });
      } else {
        qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
          empty: '',
        });
      }
      let session = await qb.getOne();
      if (!session) {
        session = await this.sessionRepo
          .createQueryBuilder('s')
          .where('s.userId = :userId', { userId: payload.userId })
          .andWhere('s.status IN (:...statuses)', {
            statuses: ['active', 'on_break'],
          })
          .orderBy('s.checkedInAt', 'DESC')
          .getOne();
      }
      if (!session) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message:
            'No active work session found. Check in first, or you may already be checked out.',
        });
      }

      const checkedOutAt = new Date();
      await this.sessionRepo.update(session.id, {
        checkedOutAt,
        status: 'completed',
      });

      const totalSecs = Math.floor(
        (checkedOutAt.getTime() - new Date(session.checkedInAt).getTime()) /
          1000,
      );
      const breakSecs = await this.sessionMetrics.sumBreakDuration(session.id);

      let activeSecs = 0;
      let idleSecs = 0;
      try {
        const metrics = await firstValueFrom(
          this.agentClient
            .send(NATS_PATTERNS.AGENT.GET_SESSION_METRICS, {
              workSessionId: session.id,
            })
            .pipe(
              timeout(5000),
              catchError(() => of({ activeSecs: 0, idleSecs: 0 })),
            ),
        );
        activeSecs = metrics?.activeSecs ?? 0;
        idleSecs = metrics?.idleSecs ?? 0;
      } catch {
        activeSecs = 0;
        idleSecs = 0;
      }

      const denominator = activeSecs + idleSecs;
      const productivityPct =
        denominator > 0
          ? this.sessionMetrics.computeProductivityPct(activeSecs, idleSecs)
          : null;

      await this.sessionRepo.update(session.id, {
        totalSecs,
        activeSecs,
        idleSecs,
        productivityPct:
          productivityPct != null ? String(productivityPct) : null,
      });

      const openTaskSessions = await this.taskSessionRepo.find({
        where: { userId: payload.userId, status: 'active' as SessionStatus },
      });
      for (const ts of openTaskSessions) {
        this.emit('time.close_open_sessions', {
          taskId: ts.taskId,
          userId: payload.userId,
        });
      }

      const updated = await this.sessionRepo.findOne({
        where: { id: session.id },
      });
      this.emit('employee.checked_out', {
        userId: payload.userId,
        orgId: payload.orgId,
        metrics: {
          totalSecs: updated?.totalSecs,
          activeSecs: updated?.activeSecs,
          idleSecs: updated?.idleSecs,
          productivityPct: updated?.productivityPct,
        },
      });
      return updated;
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.error(
        `Checkout failed: ${err instanceof Error ? err.message : String(err)}`,
        err instanceof Error ? err.stack : undefined,
      );
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message:
          'Check-out failed. Ensure time-svc database is running and reachable.',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.BREAK_START)
  async breakStart(@Payload() payload: BreakStartPayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: Not('completed') },
      order: { checkedInAt: 'DESC' },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active work session',
      });
    }

    await this.sessionRepo.update(session.id, { status: 'on_break' });
    const br = await this.breakRepo.save(
      this.breakRepo.create({
        workSessionId: session.id,
        breakType: payload.breakType ?? 'break',
        startedAt: new Date(),
      }),
    );

    this.emit('employee.status', {
      userId: payload.userId,
      orgId: payload.orgId,
      status: 'on_break',
      breakId: br.id,
    });
    return { session, break: br };
  }

  @MessagePattern(NATS_PATTERNS.TIME.BREAK_END)
  async breakEnd(@Payload() payload: BreakEndPayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: 'on_break' },
      order: { checkedInAt: 'DESC' },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No work session on break',
      });
    }

    const openBreak = await this.breakRepo.findOne({
      where: { workSessionId: session.id, endedAt: IsNull() },
    });
    if (!openBreak) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'No open break to end',
      });
    }

    const endedAt = new Date();
    const durationSecs = Math.floor(
      (endedAt.getTime() - new Date(openBreak.startedAt).getTime()) / 1000,
    );
    await this.breakRepo.update(openBreak.id, { endedAt, durationSecs });
    await this.sessionRepo.update(session.id, { status: 'active' });

    this.emit('employee.status', {
      userId: payload.userId,
      orgId: payload.orgId,
      status: 'active',
    });
    const br = await this.breakRepo.findOne({ where: { id: openBreak.id } });
    const sess = await this.sessionRepo.findOne({ where: { id: session.id } });
    return { session: sess, break: br };
  }

  @MessagePattern(NATS_PATTERNS.TIME.START_TASK_TIMER)
  async startTaskTimer(@Payload() payload: TaskTimerPayload) {
    try {
      const today = this.timezoneService.todayInTz('UTC');
      const workSessionQb = this.sessionRepo
        .createQueryBuilder('s')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.date = :today', { today })
        .andWhere('s.status = :status', { status: 'active' })
        .orderBy('s.checkedInAt', 'DESC')
        .take(1);
      const workSession = await workSessionQb.getOne();
      if (!workSession) {
        throw new RpcException({
          code: 'VALIDATION_ERROR',
          message:
            'Work session must be active (not on break, not completed). Check in first.',
        });
      }

      const existingActive = await this.taskSessionRepo.findOne({
        where: { userId: payload.userId, status: 'active' },
      });
      if (existingActive) {
        const now = new Date();
        const segment = Math.floor(
          (now.getTime() - new Date(existingActive.startedAt).getTime()) / 1000,
        );
        await this.taskSessionRepo.update(existingActive.id, {
          status: 'paused',
          pausedAt: now,
          accumulatedSecs:
            (existingActive.accumulatedSecs ?? 0) + Math.max(0, segment),
        });
      }

      const taskSession = await this.taskSessionRepo.save(
        this.taskSessionRepo.create({
          taskId: payload.taskId,
          userId: payload.userId,
          status: 'active',
          startedAt: new Date(),
          notes: payload.notes ?? null,
        }),
      );

      const taskTotalDurationSecsPriorToday =
        await this.sessionMetrics.sumEndedTaskDurationSecsForUserTaskOnWorkDate(
          payload.userId,
          payload.taskId,
          workSession.date,
        );

      this.emit('time.task_timer_started', {
        taskId: payload.taskId,
        userId: payload.userId,
        orgId: payload.orgId ?? '',
        taskSessionId: taskSession.id,
      });
      return {
        ...taskSession,
        taskTotalDurationSecsPriorToday,
      };
    } catch (err) {
      if (err instanceof RpcException) throw err;
      this.logger.warn(
        `START_TASK_TIMER failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new RpcException({
        code: 'INTERNAL_ERROR',
        message:
          err instanceof Error ? err.message : 'Failed to start task timer',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER)
  async pauseTaskTimer(@Payload() payload: TaskTimerPayload) {
    const active = await this.taskSessionRepo.findOne({
      where: {
        userId: payload.userId,
        taskId: payload.taskId,
        status: 'active',
      },
    });
    if (!active) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active task session',
      });
    }
    const now = new Date();
    const segment = Math.floor(
      (now.getTime() - new Date(active.startedAt).getTime()) / 1000,
    );
    await this.taskSessionRepo.update(active.id, {
      status: 'paused',
      pausedAt: now,
      accumulatedSecs: (active.accumulatedSecs ?? 0) + Math.max(0, segment),
    });
    return this.taskSessionRepo.findOne({ where: { id: active.id } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.RESUME_TASK_TIMER)
  async resumeTaskTimer(@Payload() payload: TaskTimerPayload) {
    const paused = await this.taskSessionRepo.findOne({
      where: {
        userId: payload.userId,
        taskId: payload.taskId,
        status: 'paused',
      },
    });
    if (!paused) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No paused task session',
      });
    }
    await this.taskSessionRepo.update(paused.id, {
      status: 'active',
      pausedAt: null,
      startedAt: new Date(),
    });
    return this.taskSessionRepo.findOne({ where: { id: paused.id } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.STOP_TASK_TIMER)
  async stopTaskTimer(@Payload() payload: TaskTimerPayload) {
    const byTask = payload.taskId && payload.taskId.trim() !== '';
    const activeWhere = byTask
      ? {
          userId: payload.userId,
          taskId: payload.taskId,
          status: 'active' as SessionStatus,
        }
      : { userId: payload.userId, status: 'active' as SessionStatus };
    const pausedWhere = byTask
      ? {
          userId: payload.userId,
          taskId: payload.taskId,
          status: 'paused' as SessionStatus,
        }
      : { userId: payload.userId, status: 'paused' as SessionStatus };
    const active = await this.taskSessionRepo.findOne({ where: activeWhere });
    if (!active) {
      const paused = await this.taskSessionRepo.findOne({ where: pausedWhere });
      if (paused) {
        const now = new Date();
        const durationSecs = this.sessionMetrics.computeTaskSessionDuration(
          paused,
          now,
        );
        const updatePayload: {
          status: SessionStatus;
          endedAt: Date;
          durationSecs: number;
          notes?: string;
        } = {
          status: 'ended',
          endedAt: now,
          durationSecs,
        };
        if (payload.notes != null && payload.notes !== '')
          updatePayload.notes = payload.notes;
        await this.taskSessionRepo.update(paused.id, updatePayload);
        this.emit('time.task_session_ended', {
          taskId: paused.taskId,
          userId: payload.userId,
          orgId: payload.orgId,
          taskSessionId: paused.id,
          durationSecs,
        });
        const stoppedPaused = await this.taskSessionRepo.findOne({
          where: { id: paused.id },
        });
        return this.withTaskTotalDurationToday(payload, stoppedPaused);
      }
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'No active or paused task session',
      });
    }

    const now = new Date();
    const durationSecs = this.sessionMetrics.computeTaskSessionDuration(
      active,
      now,
    );
    const updatePayload: {
      status: SessionStatus;
      endedAt: Date;
      durationSecs: number;
      notes?: string;
    } = {
      status: 'ended',
      endedAt: now,
      durationSecs,
    };
    if (payload.notes != null && payload.notes !== '')
      updatePayload.notes = payload.notes;
    await this.taskSessionRepo.update(active.id, updatePayload);
    this.emit('time.task_session_ended', {
      taskId: active.taskId,
      userId: payload.userId,
      orgId: payload.orgId,
      taskSessionId: active.id,
      durationSecs,
    });
    const stoppedActive = await this.taskSessionRepo.findOne({
      where: { id: active.id },
    });
    return this.withTaskTotalDurationToday(payload, stoppedActive);
  }

  @MessagePattern(NATS_PATTERNS.TIME.VALIDATE_SESSION)
  async validateSession(@Payload() payload: ValidatePayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const session = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: Not('completed') },
      order: { checkedInAt: 'DESC' },
    });
    return {
      active: !!session,
      sessionId: session?.id ?? null,
      userId: payload.userId,
      orgId: payload.orgId,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.CORRECT_SESSION)
  async correctSession(@Payload() payload: CorrectPayload) {
    if (payload.role !== 'manager' && payload.role !== 'admin') {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Only managers can correct session times',
      });
    }
    const session = await this.sessionRepo.findOne({
      where: { id: payload.workSessionId },
    });
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Work session not found',
      });
    }

    const updates: Partial<WorkSession> = {};
    if (payload.checkedInAt != null)
      updates.checkedInAt = new Date(payload.checkedInAt);
    if (payload.checkedOutAt != null)
      updates.checkedOutAt = new Date(payload.checkedOutAt);
    if (Object.keys(updates).length > 0) {
      await this.sessionRepo.update(payload.workSessionId, updates);
    }
    const updated = await this.sessionRepo.findOne({
      where: { id: payload.workSessionId },
    });
    if (updated?.checkedOutAt && updated.checkedInAt) {
      const totalSecs = Math.floor(
        (new Date(updated.checkedOutAt).getTime() -
          new Date(updated.checkedInAt).getTime()) /
          1000,
      );
      const breakSecs = await this.sessionMetrics.sumBreakDuration(
        payload.workSessionId,
      );
      const pct =
        updated.activeSecs != null &&
        updated.idleSecs != null &&
        updated.activeSecs + updated.idleSecs > 0
          ? this.sessionMetrics.computeProductivityPct(
              updated.activeSecs,
              updated.idleSecs,
            )
          : null;
      await this.sessionRepo.update(payload.workSessionId, {
        totalSecs,
        ...(pct != null && { productivityPct: String(pct) }),
      });
    }

    this.emit('time.session_corrected', {
      workSessionId: payload.workSessionId,
      userId: payload.userId,
      orgId: payload.orgId,
      reason: payload.reason,
    });
    return this.sessionRepo.findOne({ where: { id: payload.workSessionId } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_TIMELINE)
  async getTimeline(@Payload() payload: GetTimelinePayload) {
    let session: WorkSession | null = null;
    const wid = payload.workSessionId?.trim();
    const d = payload.date?.trim();
    const tz = payload.timezone?.trim() || 'UTC';
    const now = new Date();
    if (wid) {
      session = await this.sessionRepo.findOne({
        where: { id: wid },
        relations: ['breaks'],
      });
    } else if (d) {
      const orgId = payload.orgId ?? '';
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      const qb = this.sessionRepo
        .createQueryBuilder('s')
        .leftJoinAndSelect('s.breaks', 'breaks')
        .where('s.userId = :userId', { userId: payload.userId })
        .andWhere('s.checkedInAt < :dayEndExcl', { dayEndExcl: endExclusiveUtc })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :dayStart', {
          dayStart: startUtc,
          now,
        })
        .orderBy('s.checkedInAt', 'DESC');
      if (orgId) {
        qb.andWhere('s.organizationId = :orgId', { orgId });
      } else {
        qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
          empty: '',
        });
      }
      session = await qb.getOne();
    }
    if (!session) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message:
          'Work session not found. Pass workSessionId or date (YYYY-MM-DD).',
      });
    }
    if (session.userId !== payload.userId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Access denied.' });
    }

    let taskSessions;
    if (d) {
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      taskSessions = await this.taskSessionRepo
        .createQueryBuilder('ts')
        .where('ts.user_id = :userId', { userId: session.userId })
        .andWhere('ts.started_at < :taskDayEnd', { taskDayEnd: endExclusiveUtc })
        .andWhere('COALESCE(ts.ended_at, :now) > :taskDayStart', {
          taskDayStart: startUtc,
          now,
        })
        .getMany();
    } else {
      const sessionEnd = session.checkedOutAt ?? now;
      taskSessions = await this.taskSessionRepo
        .createQueryBuilder('ts')
        .where('ts.user_id = :userId', { userId: session.userId })
        .andWhere('ts.started_at < :sessionEnd', { sessionEnd })
        .andWhere('COALESCE(ts.ended_at, :now) > :sessionStart', {
          sessionStart: session.checkedInAt,
          now,
        })
        .getMany();
    }

    const items: Array<{
      type: string;
      start: Date;
      end?: Date;
      data: unknown;
    }> = [];
    items.push({
      type: 'work_session',
      start: session.checkedInAt,
      end: session.checkedOutAt ?? undefined,
      data: session,
    });
    for (const b of session.breaks ?? []) {
      items.push({
        type: 'break',
        start: b.startedAt,
        end: b.endedAt ?? undefined,
        data: b,
      });
    }
    for (const ts of taskSessions) {
      items.push({
        type: 'task_session',
        start: ts.startedAt,
        end: ts.endedAt ?? undefined,
        data: ts,
      });
    }
    items.sort(
      (a, b) => new Date(a.start).getTime() - new Date(b.start).getTime(),
    );
    return { workSession: session, items };
  }

  /** Open work session (checked in, not checked out). No org filter — used by manager dashboard; matches portal check-in even when `organization_id` is empty. */
  @MessagePattern(NATS_PATTERNS.TIME.GET_ACTIVE_WORK_SESSION_TODAY)
  async getActiveWorkSessionToday(
    @Payload() payload: { userId: string; date?: string; timezone?: string },
  ) {
    const now = new Date();
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId })
      .andWhere('s.status IN (:...st)', { st: ['active', 'on_break'] })
      .andWhere('s.checkedOutAt IS NULL')
      .orderBy('s.checkedInAt', 'DESC')
      .take(1);
    const d = payload.date?.trim();
    if (d) {
      const tz = payload.timezone?.trim() || 'UTC';
      const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(d, tz);
      qb.andWhere('s.checkedInAt < :dayEndExcl', { dayEndExcl: endExclusiveUtc })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :dayStart', {
          dayStart: startUtc,
          now,
        });
    }
    const session = await qb.getOne();
    return session
      ? {
          id: session.id,
          userId: session.userId,
          organizationId: session.organizationId,
          status: session.status,
          checkedInAt: session.checkedInAt,
          date: session.date,
        }
      : null;
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_SESSIONS)
  async getSessions(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      from?: string;
      to?: string;
      timezone?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const orgId = payload.orgId ?? '';
    const tz = payload.timezone?.trim() || 'UTC';
    const now = new Date();
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId });
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    if (payload.from?.trim() && payload.to?.trim()) {
      const { startUtc: fromStart } = this.timezoneService.dayBounds(
        payload.from.trim(),
        tz,
      );
      const { endExclusiveUtc: toEndExcl } = this.timezoneService.dayBounds(
        payload.to.trim(),
        tz,
      );
      qb.andWhere('s.checkedInAt < :rangeEndExcl', { rangeEndExcl: toEndExcl })
        .andWhere('COALESCE(s.checkedOutAt, :now) > :rangeStart', {
          rangeStart: fromStart,
          now,
        });
    } else if (payload.from?.trim()) {
      const { startUtc: fromStart } = this.timezoneService.dayBounds(
        payload.from.trim(),
        tz,
      );
      qb.andWhere('COALESCE(s.checkedOutAt, :now) > :rangeStart', {
        rangeStart: fromStart,
        now,
      });
    } else if (payload.to?.trim()) {
      const { endExclusiveUtc: toEndExcl } = this.timezoneService.dayBounds(
        payload.to.trim(),
        tz,
      );
      qb.andWhere('s.checkedInAt < :rangeEndExcl', { rangeEndExcl: toEndExcl });
    }
    qb.orderBy('s.date', 'DESC').addOrderBy('s.checkedInAt', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    let limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    if (payload.from && payload.to && limit < 20) {
      limit = Math.max(limit, 20);
    }
    qb.skip((page - 1) * limit).take(limit);
    const [sessions, total] = await qb
      .leftJoinAndSelect('s.breaks', 'breaks')
      .getManyAndCount();
    await this.enrichSessionsWithActivityMetrics(sessions);
    return { data: sessions, total, page, limit };
  }

  @MessagePattern(NATS_PATTERNS.TIME.SUMMARY_TODAY)
  async summaryToday(
    @Payload() payload: { userId: string; orgId?: string; timezone?: string },
  ) {
    const orgId = payload.orgId ?? '';
    const tz = payload.timezone?.trim() || 'UTC';
    const today = this.timezoneService.todayInTz(tz);
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId })
      .andWhere(
        new Brackets((wb) => {
          wb.where('s.date = :today', { today }).orWhere(
            new Brackets((ob) => {
              ob.where('s.checkedOutAt IS NULL').andWhere('s.date <> :today', {
                today,
              });
            }),
          );
        }),
      );
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    const sessions = await qb.getMany();
    await this.enrichSessionsWithActivityMetrics(sessions);
    let totalSecs = 0;
    let activeSecs = 0;
    let idleSecs = 0;
    let completedCount = 0;
    for (const s of sessions) {
      totalSecs += s.totalSecs ?? 0;
      activeSecs += s.activeSecs ?? 0;
      idleSecs += s.idleSecs ?? 0;
      if (s.status === 'completed' && s.totalSecs != null) completedCount++;
    }
    const denominator = activeSecs + idleSecs;
    const productivityPct =
      denominator > 0 ? Math.round((activeSecs / denominator) * 100) : null;
    return {
      totalHours: Math.round((totalSecs / 3600) * 100) / 100,
      totalSecs,
      activeHours: Math.round((activeSecs / 3600) * 100) / 100,
      activeSecs,
      idleHours: Math.round((idleSecs / 3600) * 100) / 100,
      idleSecs,
      productivityPct,
      sessionCount: sessions.length,
      completedSessionCount: completedCount,
    };
  }

  /**
   * Rollup for one calendar day (`date` = YYYY-MM-DD) in the user's timezone:
   * work sessions whose `date` column equals that day. Used for employee dashboard 7-day chart.
   */
  @MessagePattern(NATS_PATTERNS.TIME.SUMMARY_FOR_DATE)
  async summaryForDate(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      timezone?: string;
      date: string;
    },
  ) {
    const orgId = payload.orgId ?? '';
    const day = payload.date?.trim();
    if (!day) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'date is required (YYYY-MM-DD).',
      });
    }
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.userId = :userId', { userId: payload.userId })
      .andWhere('s.date = :day', { day });
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    const sessions = await qb.getMany();
    await this.enrichSessionsWithActivityMetrics(sessions);
    let totalSecs = 0;
    let activeSecs = 0;
    let idleSecs = 0;
    let completedCount = 0;
    for (const s of sessions) {
      totalSecs += s.totalSecs ?? 0;
      activeSecs += s.activeSecs ?? 0;
      idleSecs += s.idleSecs ?? 0;
      if (s.status === 'completed' && s.totalSecs != null) completedCount++;
    }
    const denominator = activeSecs + idleSecs;
    const productivityPct =
      denominator > 0 ? Math.round((activeSecs / denominator) * 100) : null;
    return {
      date: day,
      totalHours: Math.round((totalSecs / 3600) * 100) / 100,
      totalSecs,
      activeHours: Math.round((activeSecs / 3600) * 100) / 100,
      activeSecs,
      idleHours: Math.round((idleSecs / 3600) * 100) / 100,
      idleSecs,
      productivityPct,
      sessionCount: sessions.length,
      completedSessionCount: completedCount,
    };
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_BREAKS)
  async getBreaks(
    @Payload()
    payload: {
      userId: string;
      orgId?: string;
      date?: string;
      startDate?: string;
      endDate?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const orgId = payload.orgId ?? '';
    const qb = this.breakRepo
      .createQueryBuilder('b')
      .innerJoinAndSelect('b.workSession', 's')
      .where('s.userId = :userId', { userId: payload.userId });
    if (orgId) {
      qb.andWhere('s.organizationId = :orgId', { orgId });
    } else {
      qb.andWhere('(s.organizationId = :empty OR s.organizationId IS NULL)', {
        empty: '',
      });
    }
    if (payload.date) qb.andWhere('s.date = :date', { date: payload.date });
    if (payload.startDate)
      qb.andWhere('s.date >= :startDate', { startDate: payload.startDate });
    if (payload.endDate)
      qb.andWhere('s.date <= :endDate', { endDate: payload.endDate });
    qb.orderBy('b.startedAt', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 50));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    const breaks = data.map((b) => ({
      id: b.id,
      workSessionId: b.workSessionId,
      breakType: b.breakType,
      startedAt: b.startedAt,
      endedAt: b.endedAt,
      durationSecs: b.durationSecs,
      date: b.workSession.date,
    }));
    return { data: breaks, total, page, limit };
  }

  @EventPattern('task.completed')
  async onTaskCompleted(payload: { taskId: string }) {
    await this.taskSessionRepo.update(
      { taskId: payload.taskId, status: 'active' as SessionStatus },
      { status: 'ended', endedAt: new Date() },
    );
    const paused = await this.taskSessionRepo.find({
      where: { taskId: payload.taskId, status: 'paused' },
    });
    for (const p of paused) {
      const durationSecs = this.sessionMetrics.computeTaskSessionDuration(p);
      await this.taskSessionRepo.update(p.id, {
        status: 'ended',
        endedAt: new Date(),
        durationSecs,
      });
    }
  }

  @EventPattern('task.cancelled')
  async onTaskCancelled(payload: { taskId: string }) {
    await this.taskSessionRepo.update(
      { taskId: payload.taskId, status: 'active' as SessionStatus },
      { status: 'ended', endedAt: new Date() },
    );
    const paused = await this.taskSessionRepo.find({
      where: { taskId: payload.taskId, status: 'paused' },
    });
    for (const p of paused) {
      const durationSecs = this.sessionMetrics.computeTaskSessionDuration(p);
      await this.taskSessionRepo.update(p.id, {
        status: 'ended',
        endedAt: new Date(),
        durationSecs,
      });
    }
  }

  /** Calendar day key for summing ended stints (matches `work_sessions.date` when checked in today). */
  private async resolveWorkDateForUser(
    userId: string,
    fallbackFromTaskStartedAt: Date,
  ): Promise<string> {
    const today = this.timezoneService.todayInTz('UTC');
    const ws = await this.sessionRepo.findOne({
      where: { userId, date: today },
      order: { checkedInAt: 'DESC' },
    });
    if (ws?.date) return ws.date;
    return fallbackFromTaskStartedAt.toISOString().slice(0, 10);
  }

  private async withTaskTotalDurationToday(
    payload: TaskTimerPayload,
    row: TaskSession | null,
  ): Promise<TaskSession & { taskTotalDurationSecsToday: number }> {
    if (!row) {
      throw new RpcException({
        code: 'INTERNAL_ERROR',
        message: 'Task session row missing after stop',
      });
    }
    const workDate = await this.resolveWorkDateForUser(
      payload.userId,
      new Date(row.startedAt),
    );
    const taskTotalDurationSecsToday =
      await this.sessionMetrics.sumEndedTaskDurationSecsForUserTaskOnWorkDate(
        payload.userId,
        row.taskId,
        workDate,
      );
    return { ...row, taskTotalDurationSecsToday };
  }
}
