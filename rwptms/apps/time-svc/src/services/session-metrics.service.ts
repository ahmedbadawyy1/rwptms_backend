import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WorkSessionBreak } from '../entities/work-session-break.entity';
import { TaskSession } from '../entities/task-session.entity';
import { TimezoneService } from './timezone.service';

@Injectable()
export class SessionMetricsService {
  constructor(
    @InjectRepository(WorkSessionBreak)
    private readonly breakRepo: Repository<WorkSessionBreak>,
    @InjectRepository(TaskSession)
    private readonly taskSessionRepo: Repository<TaskSession>,
    private readonly timezoneService: TimezoneService,
  ) {}

  /**
   * productivityPct = activeSecs / (activeSecs + idleSecs) * 100
   * (break time is excluded from denominator by caller)
   */
  computeProductivityPct(
    activeSecs: number,
    idleSecs: number,
    _breakSecs?: number,
  ): number | null {
    const total = activeSecs + idleSecs;
    if (total <= 0) return null;
    const pct = (activeSecs / total) * 100;
    return Math.round(pct * 100) / 100;
  }

  /**
   * Sum durationSecs of all completed breaks for a work session.
   */
  async sumBreakDuration(workSessionId: string): Promise<number> {
    const result = await this.breakRepo
      .createQueryBuilder('b')
      .select('COALESCE(SUM(b.duration_secs), 0)', 'total')
      .where('b.work_session_id = :workSessionId', { workSessionId })
      .andWhere('b.ended_at IS NOT NULL')
      .getRawOne<{ total: string }>();
    return Number(result?.total ?? 0);
  }

  /**
   * Total duration for a task session (all segments: active + accumulated).
   * For **paused**, completed segments are already folded into `accumulatedSecs`
   * at pause time — do not add (pausedAt - startedAt) again or it double-counts.
   */
  computeTaskSessionDuration(session: TaskSession, now?: Date): number {
    if (session.status === 'ended' && session.durationSecs != null) {
      return session.durationSecs;
    }
    if (session.status === 'paused') {
      return session.accumulatedSecs ?? 0;
    }
    const end = session.endedAt ?? now ?? new Date();
    const endTime =
      end instanceof Date ? end.getTime() : new Date(end).getTime();
    let currentSegment = 0;
    if (session.status === 'active' && session.startedAt) {
      currentSegment = Math.floor(
        (endTime - new Date(session.startedAt).getTime()) / 1000,
      );
      currentSegment = Math.max(0, currentSegment);
    }
    return (session.accumulatedSecs ?? 0) + currentSegment;
  }

  /**
   * Sum of `duration_secs` for all **ended** task sessions for this user+task
   * whose `started_at` falls on the given work-session calendar day (UTC bounds).
   */
  async sumEndedTaskDurationSecsForUserTaskOnWorkDate(
    userId: string,
    taskId: string,
    workDateIso: string,
  ): Promise<number> {
    const { startUtc, endExclusiveUtc } = this.timezoneService.dayBounds(
      workDateIso,
      'UTC',
    );
    const result = await this.taskSessionRepo
      .createQueryBuilder('ts')
      .select('COALESCE(SUM(ts.duration_secs), 0)', 'total')
      .where('ts.user_id = :userId', { userId })
      .andWhere('ts.task_id = :taskId', { taskId })
      .andWhere('ts.status = :st', { st: 'ended' })
      .andWhere('ts.started_at >= :start', { start: startUtc })
      .andWhere('ts.started_at < :endEx', { endEx: endExclusiveUtc })
      .getRawOne<{ total: string }>();
    return Number(result?.total ?? 0);
  }
}
