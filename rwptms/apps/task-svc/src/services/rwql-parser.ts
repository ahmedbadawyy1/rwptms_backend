import type { SelectQueryBuilder } from 'typeorm';
import type { Issue } from '../entities/issue.entity';

/** Context resolved before applying RWQL (async sprint lookup, etc.). */
export type RwqlContext = {
  userId: string;
  projectId: string;
  /** Resolved active sprint id for activeSprint() — null if none */
  activeSprintId: string | null;
  today: string;
};

const PRIORITY_ORDER_CASE = `
  CASE i.priority
    WHEN 'Critical' THEN 1
    WHEN 'High' THEN 2
    WHEN 'Medium' THEN 3
    WHEN 'Low' THEN 4
    WHEN 'Trivial' THEN 5
    ELSE 6
  END
`;

function stripQuotes(s: string): string {
  const t = s.trim();
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

/**
 * Parses a subset of RWQL into TypeORM QueryBuilder fragments.
 * Supports AND-combined clauses; ORDER BY … at end (optional).
 */
export function splitRwqlWhereAndOrder(rwql: string): {
  wherePart: string;
  orderPart: string | null;
} {
  const trimmed = rwql.trim();
  if (!trimmed) return { wherePart: '', orderPart: null };
  const orderIdx = trimmed.toUpperCase().lastIndexOf(' ORDER BY ');
  if (orderIdx === -1) return { wherePart: trimmed, orderPart: null };
  return {
    wherePart: trimmed.slice(0, orderIdx).trim(),
    orderPart: trimmed.slice(orderIdx + 10).trim(),
  };
}

function parseInList(inner: string): string[] {
  return inner
    .split(',')
    .map((x) => stripQuotes(x.trim()))
    .filter(Boolean);
}

/**
 * Apply WHERE clauses from RWQL to an existing qb on alias `i` for `issues`.
 * Assumes qb already has project_id and deleted_at filters.
 */
export function applyRwqlWhere(
  qb: SelectQueryBuilder<Issue>,
  wherePart: string,
  ctx: RwqlContext,
): void {
  if (!wherePart.trim()) return;

  const clauses = splitAndClauses(wherePart);
  let paramIdx = 0;
  const next = (base: string) => `${base}_${++paramIdx}`;

  for (const raw of clauses) {
    const clause = raw.trim();
    if (!clause) continue;

    // status IN (a, b)
    let m = clause.match(/^status\s+IN\s*\(([^)]*)\)/i);
    if (m) {
      const vals = parseInList(m[1]);
      const p = next('st');
      qb.andWhere(`i.status IN (:...${p})`, { [p]: vals });
      continue;
    }

    // status = x
    m = clause.match(/^status\s*=\s*(\S+)/i);
    if (m) {
      const p = next('st');
      qb.andWhere(`i.status = :${p}`, { [p]: stripQuotes(m[1]) });
      continue;
    }

    // assignee = me()
    if (/^assignee\s*=\s*me\s*\(\s*\)/i.test(clause)) {
      qb.andWhere('i.assignee_id = :rwqlMe', { rwqlMe: ctx.userId });
      continue;
    }

    // assignee IS EMPTY
    if (/^assignee\s+IS\s+EMPTY/i.test(clause)) {
      qb.andWhere('i.assignee_id IS NULL');
      continue;
    }

    // assignee = uuid
    m = clause.match(/^assignee\s*=\s*([0-9a-f-]{36})/i);
    if (m) {
      const p = next('asg');
      qb.andWhere(`i.assignee_id = :${p}`, { [p]: m[1] });
      continue;
    }

    // priority = x
    m = clause.match(/^priority\s*=\s*(\S+)/i);
    if (m) {
      const p = next('pr');
      qb.andWhere(`i.priority = :${p}`, { [p]: stripQuotes(m[1]) });
      continue;
    }

    // type / issue_type = x
    m = clause.match(/^(?:type|issue_type)\s*=\s*(\S+)/i);
    if (m) {
      const p = next('tp');
      qb.andWhere(`i.issue_type = :${p}`, { [p]: stripQuotes(m[1]) });
      continue;
    }

    // sprint = activeSprint()
    if (/^sprint\s*=\s*activeSprint\s*\(\s*\)/i.test(clause)) {
      if (ctx.activeSprintId) {
        const p = next('sp');
        qb.andWhere(`i.sprint_id = :${p}`, { [p]: ctx.activeSprintId });
      } else {
        qb.andWhere('1=0');
      }
      continue;
    }

    // sprint = uuid
    m = clause.match(/^sprint\s*=\s*([0-9a-f-]{36})/i);
    if (m) {
      const p = next('sp');
      qb.andWhere(`i.sprint_id = :${p}`, { [p]: m[1] });
      continue;
    }

    // epic = uuid
    m = clause.match(/^epic\s*=\s*([0-9a-f-]{36})/i);
    if (m) {
      const p = next('ep');
      qb.andWhere(`i.epic_id = :${p}`, { [p]: m[1] });
      continue;
    }

    // version = uuid (JP-074)
    m = clause.match(/^version\s*=\s*([0-9a-f-]{36})/i);
    if (m) {
      const p = next('ver');
      qb.andWhere(`i.version_id = :${p}`, { [p]: m[1] });
      continue;
    }

    if (/^version\s+IS\s+EMPTY/i.test(clause)) {
      qb.andWhere('i.version_id IS NULL');
      continue;
    }

    // label = x  (single label must be in array)
    m = clause.match(/^label\s*=\s*(\S+)/i);
    if (m) {
      const label = stripQuotes(m[1]);
      const p = next('lb');
      qb.andWhere(`:${p} = ANY(i.labels)`, { [p]: label });
      continue;
    }

    // label IN (a, b)
    m = clause.match(/^label\s+IN\s*\(([^)]*)\)/i);
    if (m) {
      const labels = parseInList(m[1]);
      const p = next('lbs');
      qb.andWhere(`i.labels && :${p}::text[]`, { [p]: labels });
      continue;
    }

    // storyPoints op num
    m = clause.match(/^storyPoints\s*(<=|>=|=|!=|<|>)\s*(\d+)/i);
    if (m) {
      const op = m[1];
      const p = next('spn');
      qb.andWhere(`i.story_points ${op} :${p}`, { [p]: Number(m[2]) });
      continue;
    }

    // storyPoints IS EMPTY
    if (/^storyPoints\s+IS\s+EMPTY/i.test(clause)) {
      qb.andWhere('i.story_points IS NULL');
      continue;
    }

    // created op value (today, -7d, YYYY-MM-DD)
    m = clause.match(/^created\s*(<=|>=|=|!=|<|>)\s*(\S+)/i);
    if (m) {
      const op = m[1];
      const val = resolveDateToken(m[2], ctx.today);
      const p = next('cr');
      qb.andWhere(`i.created_at::date ${op} :${p}::date`, { [p]: val });
      continue;
    }

    // due op value
    m = clause.match(/^due\s*(<=|>=|=|!=|<|>)\s*(\S+)/i);
    if (m) {
      const op = m[1];
      const val = resolveDateToken(m[2], ctx.today);
      const p = next('du');
      qb.andWhere(`i.due_date ${op} :${p}::date`, { [p]: val });
      continue;
    }
  }
}

function resolveDateToken(token: string, today: string): string {
  const t = stripQuotes(token);
  if (t.toLowerCase() === 'today()') return today;
  const rel = t.match(/^(-?\d+)d$/i);
  if (rel) {
    const d = new Date(today + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() + Number(rel[1]));
    return d.toISOString().slice(0, 10);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  return today;
}

function splitAndClauses(wherePart: string): string[] {
  return wherePart
    .split(/\s+AND\s+/i)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Apply ORDER BY from RWQL order part or fallback string. */
export function applyRwqlOrder(
  qb: SelectQueryBuilder<Issue>,
  orderPart: string | null,
  fallback?: string,
): void {
  const raw = (orderPart ?? fallback ?? 'rank ASC').trim();
  const parts = raw.split(/\s*,\s*/);
  let first = true;
  for (const part of parts) {
    const tokens = part.trim().split(/\s+/);
    const field = (tokens[0] ?? '').toLowerCase();
    const dir = (tokens[1] ?? 'ASC').toUpperCase() === 'DESC' ? 'DESC' : 'ASC';
    const colExpr =
      field === 'priority'
        ? PRIORITY_ORDER_CASE.trim()
        : field === 'created'
          ? 'i.created_at'
          : field === 'updated'
            ? 'i.updated_at'
            : field === 'rank'
              ? 'i.rank'
              : field === 'duedate'
                ? 'i.due_date'
                : 'i.rank';
    if (first) {
      qb.orderBy(colExpr, dir);
      first = false;
    } else {
      qb.addOrderBy(colExpr, dir);
    }
  }
}
