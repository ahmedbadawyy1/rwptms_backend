import type { IssuePriority } from '../constants/issue.enums';

export function toIssuePriority(p?: string): IssuePriority {
  if (!p) return 'Medium';
  const lower = String(p).toLowerCase();
  const map: Record<string, IssuePriority> = {
    critical: 'Critical',
    high: 'High',
    medium: 'Medium',
    low: 'Low',
    trivial: 'Trivial',
  };
  if (map[lower]) return map[lower];
  if (['Critical', 'High', 'Medium', 'Low', 'Trivial'].includes(String(p)))
    return p as IssuePriority;
  return 'Medium';
}

export function hoursToSeconds(h: number | undefined | null): number {
  if (h == null || Number.isNaN(Number(h))) return 0;
  return Math.round(Number(h) * 3600);
}
