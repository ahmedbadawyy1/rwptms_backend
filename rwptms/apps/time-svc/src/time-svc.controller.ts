import { Controller, Inject, Logger } from '@nestjs/common';
import { MessagePattern, Payload, RpcException } from '@nestjs/microservices';
import { EventPattern } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, Not, IsNull, In } from 'typeorm';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom, timeout, catchError, of } from 'rxjs';
import { NATS_PATTERNS } from '@rwptms/shared';
import {
  WorkSession,
  WorkSessionBreak,
  TaskSession,
} from './entities';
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

type BreakStartPayload = { userId: string; orgId: string; breakType?: BreakType };

type BreakEndPayload = { userId: string; orgId: string };

type TaskTimerPayload = { userId: string; orgId: string; taskId: string; notes?: string | null };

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

type GetTimelinePayload = { userId: string; orgId: string; workSessionId: string };

const AGENT_GET_SESSION_METRICS = 'agent.get_session_metrics';

@Controller()
export class TimeSvcController {
  private readonly logger = new Logger(TimeSvcController.name);

  constructor(
    @InjectRepository(WorkSession) private readonly sessionRepo: Repository<WorkSession>,
    @InjectRepository(WorkSessionBreak) private readonly breakRepo: Repository<WorkSessionBreak>,
    @InjectRepository(TaskSession) private readonly taskSessionRepo: Repository<TaskSession>,
    private readonly timezoneService: TimezoneService,
    private readonly sessionMetrics: SessionMetricsService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @Inject('AGENT_SERVICE') private readonly agentClient: ClientProxy,
  ) {}

  private emit(event: string, payload: Record<string, unknown>): void {
    this.eventClient.emit(event, payload);
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKIN)
  async checkin(@Payload() payload: CheckinPayload) {
    try {
      const timezone = payload.timezone ?? 'UTC';
      const today = this.timezoneService.todayInTz(timezone);

      const activeSession = await this.sessionRepo.findOne({
        where: {
          userId: payload.userId,
          organizationId: payload.orgId,
          date: today,
          status: In(['active', 'on_break']),
        },
      });
      if (activeSession) {
        throw new RpcException({
          code: 'ACTIVE_SESSION_EXISTS',
          message: 'Already checked in for today. Check out first to start a new session.',
        });
      }

      const session = await this.sessionRepo.save(
        this.sessionRepo.create({
          userId: payload.userId,
          organizationId: payload.orgId,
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
      this.logger.error(`Checkin failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined);
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Check-in failed. Ensure time-svc database (rwptms_time) is running and reachable.',
      });
    }
  }

  @MessagePattern(NATS_PATTERNS.TIME.CHECKOUT)
  async checkout(@Payload() payload: CheckoutPayload) {
    try {
      const today = this.timezoneService.todayInTz('UTC');
      const activeStatuses = In(['active', 'on_break']);
      let session = await this.sessionRepo.findOne({
        where: {
          userId: payload.userId,
          organizationId: payload.orgId,
          date: today,
          status: activeStatuses,
        },
        order: { checkedInAt: 'DESC' },
      });
      if (!session) {
        session = await this.sessionRepo.findOne({
          where: {
            userId: payload.userId,
            organizationId: payload.orgId,
            status: activeStatuses,
          },
          order: { checkedInAt: 'DESC' },
        });
      }
      if (!session) {
        throw new RpcException({
          code: 'NOT_FOUND',
          message: 'No active work session found for today',
        });
      }

      const checkedOutAt = new Date();
      await this.sessionRepo.update(session.id, {
        checkedOutAt,
        status: 'completed',
      });

      const totalSecs = Math.floor((checkedOutAt.getTime() - new Date(session.checkedInAt).getTime()) / 1000);
      const breakSecs = await this.sessionMetrics.sumBreakDuration(session.id);

      let activeSecs = 0;
      let idleSecs = 0;
      try {
        const metrics = await firstValueFrom(
          this.agentClient.send(AGENT_GET_SESSION_METRICS, { workSessionId: session.id }).pipe(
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
        productivityPct: productivityPct != null ? String(productivityPct) : null,
      });

      const openTaskSessions = await this.taskSessionRepo.find({
        where: { userId: payload.userId, status: 'active' as SessionStatus },
      });
      for (const ts of openTaskSessions) {
        this.emit('time.close_open_sessions', { taskId: ts.taskId, userId: payload.userId });
      }

      const updated = await this.sessionRepo.findOne({ where: { id: session.id } });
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
      this.logger.error(`Checkout failed: ${err instanceof Error ? err.message : String(err)}`, err instanceof Error ? err.stack : undefined);
      throw new RpcException({
        code: 'SERVICE_UNAVAILABLE',
        message: 'Check-out failed. Ensure time-svc database is running and reachable.',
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
      throw new RpcException({ code: 'NOT_FOUND', message: 'No active work session' });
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
      throw new RpcException({ code: 'NOT_FOUND', message: 'No work session on break' });
    }

    const openBreak = await this.breakRepo.findOne({
      where: { workSessionId: session.id, endedAt: IsNull() },
    });
    if (!openBreak) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'No open break to end' });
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
    return this.breakRepo.findOne({ where: { id: openBreak.id } });
  }

  @MessagePattern(NATS_PATTERNS.TIME.START_TASK_TIMER)
  async startTaskTimer(@Payload() payload: TaskTimerPayload) {
    const today = this.timezoneService.todayInTz('UTC');
    const workSession = await this.sessionRepo.findOne({
      where: { userId: payload.userId, date: today, status: 'active' },
      order: { checkedInAt: 'DESC' },
    });
    if (!workSession) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Work session must be active (not on break, not completed)',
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
        accumulatedSecs: (existingActive.accumulatedSecs ?? 0) + Math.max(0, segment),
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

    this.emit('time.task_timer_started', {
      taskId: payload.taskId,
      userId: payload.userId,
      orgId: payload.orgId,
      taskSessionId: taskSession.id,
    });
    return taskSession;
  }

  @MessagePattern(NATS_PATTERNS.TIME.PAUSE_TASK_TIMER)
  async pauseTaskTimer(@Payload() payload: TaskTimerPayload) {
    const active = await this.taskSessionRepo.findOne({
      where: { userId: payload.userId, taskId: payload.taskId, status: 'active' },
    });
    if (!active) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'No active task session' });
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
      where: { userId: payload.userId, taskId: payload.taskId, status: 'paused' },
    });
    if (!paused) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'No paused task session' });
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
      ? { userId: payload.userId, taskId: payload.taskId, status: 'active' as SessionStatus }
      : { userId: payload.userId, status: 'active' as SessionStatus };
    const pausedWhere = byTask
      ? { userId: payload.userId, taskId: payload.taskId, status: 'paused' as SessionStatus }
      : { userId: payload.userId, status: 'paused' as SessionStatus };
    const active = await this.taskSessionRepo.findOne({ where: activeWhere });
    if (!active) {
      const paused = await this.taskSessionRepo.findOne({ where: pausedWhere });
      if (paused) {
        const now = new Date();
        const durationSecs = this.sessionMetrics.computeTaskSessionDuration(paused, now);
        const updatePayload: { status: SessionStatus; endedAt: Date; durationSecs: number; notes?: string } = {
          status: 'ended',
          endedAt: now,
          durationSecs,
        };
        if (payload.notes != null && payload.notes !== '') updatePayload.notes = payload.notes;
        await this.taskSessionRepo.update(paused.id, updatePayload);
        this.emit('time.task_session_ended', {
          taskId: paused.taskId,
          userId: payload.userId,
          orgId: payload.orgId,
          taskSessionId: paused.id,
          durationSecs,
        });
        return this.taskSessionRepo.findOne({ where: { id: paused.id } });
      }
      throw new RpcException({ code: 'NOT_FOUND', message: 'No active or paused task session' });
    }

    const now = new Date();
    const durationSecs = this.sessionMetrics.computeTaskSessionDuration(active, now);
    const updatePayload: { status: SessionStatus; endedAt: Date; durationSecs: number; notes?: string } = {
      status: 'ended',
      endedAt: now,
      durationSecs,
    };
    if (payload.notes != null && payload.notes !== '') updatePayload.notes = payload.notes;
    await this.taskSessionRepo.update(active.id, updatePayload);
    this.emit('time.task_session_ended', {
      taskId: active.taskId,
      userId: payload.userId,
      orgId: payload.orgId,
      taskSessionId: active.id,
      durationSecs,
    });
    return this.taskSessionRepo.findOne({ where: { id: active.id } });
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
      throw new RpcException({ code: 'NOT_FOUND', message: 'Work session not found' });
    }

    const updates: Partial<WorkSession> = {};
    if (payload.checkedInAt != null) updates.checkedInAt = new Date(payload.checkedInAt);
    if (payload.checkedOutAt != null) updates.checkedOutAt = new Date(payload.checkedOutAt);
    if (Object.keys(updates).length > 0) {
      await this.sessionRepo.update(payload.workSessionId, updates);
    }
    const updated = await this.sessionRepo.findOne({ where: { id: payload.workSessionId } });
    if (updated?.checkedOutAt && updated.checkedInAt) {
      const totalSecs = Math.floor(
        (new Date(updated.checkedOutAt).getTime() - new Date(updated.checkedInAt).getTime()) / 1000,
      );
      const breakSecs = await this.sessionMetrics.sumBreakDuration(payload.workSessionId);
      const pct =
        updated.activeSecs != null &&
        updated.idleSecs != null &&
        updated.activeSecs + updated.idleSecs > 0
          ? this.sessionMetrics.computeProductivityPct(updated.activeSecs, updated.idleSecs)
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
    const session = await this.sessionRepo.findOne({
      where: { id: payload.workSessionId },
      relations: ['breaks'],
    });
    if (!session) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Work session not found' });
    }

    const taskSessions = await this.taskSessionRepo
      .createQueryBuilder('ts')
      .where('ts.user_id = :userId', { userId: session.userId })
      .andWhere('DATE(ts.started_at) = :date', { date: session.date })
      .getMany();

    const items: Array<{ type: string; start: Date; end?: Date; data: unknown }> = [];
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
      (a, b) =>
        new Date(a.start).getTime() - new Date(b.start).getTime(),
    );
    return { workSession: session, items };
  }

  @MessagePattern(NATS_PATTERNS.TIME.GET_SESSIONS)
  async getSessions(
    @Payload()
    payload: {
      userId: string;
      orgId: string;
      from?: string;
      to?: string;
      page?: number;
      limit?: number;
    },
  ) {
    const qb = this.sessionRepo
      .createQueryBuilder('s')
      .where('s.user_id = :userId', { userId: payload.userId })
      .andWhere('s.organization_id = :orgId', { orgId: payload.orgId });
    if (payload.from) {
      qb.andWhere('s.date >= :from', { from: payload.from });
    }
    if (payload.to) {
      qb.andWhere('s.date <= :to', { to: payload.to });
    }
    qb.orderBy('s.date', 'DESC');
    const page = Math.max(1, payload.page ?? 1);
    const limit = Math.min(100, Math.max(1, payload.limit ?? 20));
    qb.skip((page - 1) * limit).take(limit);
    const [data, total] = await qb.getManyAndCount();
    return { data, total, page, limit };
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
      await this.taskSessionRepo.update(p.id, { status: 'ended', endedAt: new Date(), durationSecs });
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
      await this.taskSessionRepo.update(p.id, { status: 'ended', endedAt: new Date(), durationSecs });
    }
  }
}
