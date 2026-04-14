import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Pool } from 'pg';
import type Redis from 'ioredis';
import { createHash } from 'crypto';

const CACHE_TTL_SEC = 3600;

/** §8 — project PM charts; reads task + project Postgres DBs directly. */
@Injectable()
export class ProjectReportsService implements OnModuleDestroy {
  private readonly logger = new Logger(ProjectReportsService.name);
  private readonly tasksPool: Pool;
  private readonly projectsPool: Pool;

  constructor(
    private readonly config: ConfigService,
    @Inject('REDIS') private readonly redis: Redis,
  ) {
    const tasksUrl =
      this.config.get<string>('TASKS_DB_URL') ??
      'postgresql://rwptms:rwptms_secret@localhost:5436/rwptms_tasks';
    const projectsUrl =
      this.config.get<string>('PROJECTS_DB_URL') ??
      'postgresql://rwptms:rwptms_secret@localhost:5435/rwptms_projects';
    this.tasksPool = new Pool({ connectionString: tasksUrl });
    this.projectsPool = new Pool({ connectionString: projectsUrl });
  }

  async onModuleDestroy(): Promise<void> {
    await this.tasksPool.end();
    await this.projectsPool.end();
  }

  private cacheKey(type: string, projectId: string, params: Record<string, unknown>): string {
    const h = createHash('sha256')
      .update(JSON.stringify(params))
      .digest('hex')
      .slice(0, 32);
    return `report:${type}:${projectId}:${h}`;
  }

  private async cached<T>(
    key: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const hit = await this.redis.get(key);
    if (hit) {
      try {
        return JSON.parse(hit) as T;
      } catch {
        // fall through
      }
    }
    const v = await fn();
    await this.redis.set(key, JSON.stringify(v), 'EX', CACHE_TTL_SEC);
    return v;
  }

  async getSprintProjectId(sprintId: string): Promise<string | null> {
    const r = await this.projectsPool.query(
      `SELECT project_id FROM sprints WHERE id = $1`,
      [sprintId],
    );
    return r.rows[0]?.project_id ?? null;
  }

  /**
   * Remaining work per day within sprint bounds (effective status at end of each day).
   */
  async burndown(
    projectId: string,
    sprintId: string,
    metric: 'points' | 'count',
  ): Promise<{ metric: string; series: Array<{ day: string; remaining: number }> }> {
    const key = this.cacheKey('project_burndown', projectId, {
      sprintId,
      metric,
    });
    return this.cached(key, async () => {
      const sprint = await this.projectsPool.query(
        `SELECT COALESCE(start_date::date, started_at::date, created_at::date) AS s_start,
                COALESCE(end_date::date, CURRENT_DATE) AS s_end
         FROM sprints WHERE id = $1 AND project_id = $2`,
        [sprintId, projectId],
      );
      const row = sprint.rows[0];
      if (!row?.s_start) {
        return { metric, series: [] };
      }
      const sStart = new Date(row.s_start);
      const sEnd = new Date(row.s_end);
      if (sStart > sEnd) {
        return { metric, series: [] };
      }

      const { rows } = await this.tasksPool.query<{
        day: Date;
        remaining_count: string;
        remaining_points: string;
      }>(
        `
        WITH days AS (
          SELECT generate_series($1::date, $2::date, '1 day'::interval)::date AS d
        )
        SELECT days.d AS day,
          COUNT(*) FILTER (WHERE LOWER(st.eff_status) NOT IN ('done', 'cancelled'))::int AS remaining_count,
          COALESCE(
            SUM(st.story_points) FILTER (WHERE LOWER(st.eff_status) NOT IN ('done', 'cancelled')),
            0
          )::float AS remaining_points
        FROM days
        CROSS JOIN LATERAL (
          SELECT i.story_points,
            COALESCE(
              (SELECT h.to_status FROM issue_status_history h
               WHERE h.issue_id = i.id AND h.changed_at < (days.d + interval '1 day')
               ORDER BY h.changed_at DESC LIMIT 1),
              i.status
            ) AS eff_status
          FROM issues i
          WHERE i.sprint_id = $3 AND i.project_id = $4 AND i.deleted_at IS NULL
        ) st
        GROUP BY days.d
        ORDER BY days.d
        `,
        [sStart, sEnd, sprintId, projectId],
      );

      const series = rows.map((r) => ({
        day: r.day instanceof Date ? r.day.toISOString().slice(0, 10) : String(r.day).slice(0, 10),
        remaining:
          metric === 'points'
            ? Math.round(Number(r.remaining_points) * 100) / 100
            : Number(r.remaining_count),
      }));

      return { metric, series };
    });
  }

  async velocity(
    projectId: string,
    lastN: number,
  ): Promise<
    Array<{
      id: string;
      name: string;
      completedAt: string | null;
      velocity: number | null;
    }>
  > {
    const n = Math.max(1, Math.min(lastN ?? 5, 50));
    const key = this.cacheKey('project_velocity', projectId, { lastN: n });
    return this.cached(key, async () => {
      const { rows } = await this.projectsPool.query<{
        id: string;
        name: string;
        completed_at: Date | null;
        velocity: number | null;
      }>(
        `SELECT id, name, completed_at, velocity
         FROM sprints
         WHERE project_id = $1 AND status = 'completed'
         ORDER BY completed_at DESC NULLS LAST
         LIMIT $2`,
        [projectId, n],
      );
      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        completedAt: r.completed_at
          ? new Date(r.completed_at).toISOString()
          : null,
        velocity: r.velocity,
      }));
    });
  }

  /**
   * Stacked counts per status over time (from nightly snapshots).
   */
  async cfd(
    projectId: string,
    daysBack: number,
  ): Promise<{
    daysBack: number;
    series: Array<{ date: string; byStatus: Record<string, number> }>;
  }> {
    const d = Math.max(1, Math.min(daysBack ?? 30, 365));
    const key = this.cacheKey('project_cfd', projectId, { daysBack: d });
    return this.cached(key, async () => {
      const { rows } = await this.tasksPool.query<{
        snapshot_date: Date;
        status: string;
        count: string;
      }>(
        `SELECT snapshot_date, status, count
         FROM issue_status_snapshots
         WHERE project_id = $1
           AND snapshot_date >= (CURRENT_DATE - ($2::int) * interval '1 day')::date
         ORDER BY snapshot_date ASC, status ASC`,
        [projectId, d],
      );

      const byDate = new Map<string, Record<string, number>>();
      for (const r of rows) {
        const dateStr =
          r.snapshot_date instanceof Date
            ? r.snapshot_date.toISOString().slice(0, 10)
            : String(r.snapshot_date).slice(0, 10);
        if (!byDate.has(dateStr)) byDate.set(dateStr, {});
        byDate.get(dateStr)![r.status] = Number(r.count);
      }

      const series = [...byDate.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, byStatus]) => ({ date, byStatus }));

      return { daysBack: d, series };
    });
  }

  async controlChart(projectId: string): Promise<{
    issues: Array<{
      id: string;
      key: string;
      title: string;
      cycleHours: number | null;
    }>;
  }> {
    const key = this.cacheKey('project_control_chart', projectId, {});
    return this.cached(key, async () => {
      const { rows } = await this.tasksPool.query<{
        id: string;
        key: string;
        title: string;
        cycle_hours: string | null;
      }>(
        `SELECT id, key, title,
                CASE WHEN started_at IS NOT NULL AND completed_at IS NOT NULL
                  THEN EXTRACT(EPOCH FROM (completed_at - started_at)) / 3600.0
                  ELSE NULL END AS cycle_hours
         FROM issues
         WHERE project_id = $1
           AND deleted_at IS NULL
           AND completed_at IS NOT NULL
           AND started_at IS NOT NULL
         ORDER BY key ASC`,
        [projectId],
      );
      return {
        issues: rows.map((r) => ({
          id: r.id,
          key: r.key,
          title: r.title,
          cycleHours:
            r.cycle_hours != null ? Math.round(Number(r.cycle_hours) * 100) / 100 : null,
        })),
      };
    });
  }

  async workload(projectId: string): Promise<{
    rows: Array<{
      assigneeId: string | null;
      issueCount: number;
      storyPoints: number;
    }>;
  }> {
    const key = this.cacheKey('project_workload', projectId, {});
    return this.cached(key, async () => {
      const { rows } = await this.tasksPool.query<{
        assignee_id: string | null;
        issue_count: string;
        story_points: string;
      }>(
        `SELECT assignee_id,
                COUNT(*)::int AS issue_count,
                COALESCE(SUM(story_points), 0)::int AS story_points
         FROM issues
         WHERE project_id = $1 AND deleted_at IS NULL
         GROUP BY assignee_id
         ORDER BY issue_count DESC`,
        [projectId],
      );
      return {
        rows: rows.map((r) => ({
          assigneeId: r.assignee_id,
          issueCount: Number(r.issue_count),
          storyPoints: Number(r.story_points),
        })),
      };
    });
  }

  async leadTime(projectId: string): Promise<{
    issues: Array<{
      id: string;
      key: string;
      title: string;
      leadHours: number | null;
    }>;
  }> {
    const key = this.cacheKey('project_lead_time', projectId, {});
    return this.cached(key, async () => {
      const { rows } = await this.tasksPool.query<{
        id: string;
        key: string;
        title: string;
        lead_hours: string | null;
      }>(
        `SELECT id, key, title,
                EXTRACT(EPOCH FROM (completed_at - created_at)) / 3600.0 AS lead_hours
         FROM issues
         WHERE project_id = $1
           AND deleted_at IS NULL
           AND completed_at IS NOT NULL
         ORDER BY key ASC`,
        [projectId],
      );
      return {
        issues: rows.map((r) => ({
          id: r.id,
          key: r.key,
          title: r.title,
          leadHours:
            r.lead_hours != null ? Math.round(Number(r.lead_hours) * 100) / 100 : null,
        })),
      };
    });
  }

  /** Nightly job — §8 CFD source data. */
  async insertIssueStatusSnapshots(): Promise<void> {
    try {
      await this.tasksPool.query(`
        INSERT INTO issue_status_snapshots (project_id, status, count, snapshot_date)
        SELECT project_id, status, COUNT(*)::int, CURRENT_DATE
        FROM issues
        WHERE deleted_at IS NULL
        GROUP BY project_id, status
        ON CONFLICT (project_id, status, snapshot_date)
        DO UPDATE SET count = EXCLUDED.count
      `);
    } catch (e) {
      this.logger.warn(`insertIssueStatusSnapshots: ${String(e)}`);
    }
  }
}
