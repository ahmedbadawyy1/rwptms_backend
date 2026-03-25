import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { WorkSessionBreak } from '../entities/work-session-break.entity.js';
import { TaskSession } from '../entities/task-session.entity.js';

@Injectable()
export class SessionMetricsService {
  constructor(
    @InjectRepository(WorkSessionBreak)
    private readonly breakRepo: Repository<WorkSessionBreak>,
    @InjectRepository(TaskSession)
    private readonly taskSessionRepo: Repository<TaskSession>,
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
   */
  computeTaskSessionDuration(session: TaskSession, now?: Date): number {
    if (session.status === 'ended' && session.durationSecs != null) {
      return session.durationSecs;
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
    } else if (
      session.status === 'paused' &&
      session.pausedAt &&
      session.startedAt
    ) {
      currentSegment = Math.floor(
        (new Date(session.pausedAt).getTime() -
          new Date(session.startedAt).getTime()) /
          1000,
      );
      currentSegment = Math.max(0, currentSegment);
    }
    return (session.accumulatedSecs ?? 0) + currentSegment;
  }
}
