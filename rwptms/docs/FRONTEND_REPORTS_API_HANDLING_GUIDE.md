# Frontend Reports API Handling Guide

This guide defines how frontend should call and handle Reports-related APIs safely, including:

- request payload normalization
- response adaptation to UI models
- graceful handling for `no subscribers listening` and service crashes
- role-aware fallback behavior

Use this as the single source of truth for Reports pages:

- `/admin/team-dashboard`
- `/admin/compliance-center`
- `/admin/targets-management`
- `/admin/reports-export`
- `/admin/threshold-alerts`
- `/admin/reports`
- `/admin/kpi`

---

## 1) Critical Runtime Realities

Observed backend behavior from logs:

- `report-svc` can crash on invalid payloads (for example missing `metricName`, invalid UUID empty string).
- When `report-svc` is down, gateway returns:
  - `INTERNAL_ERROR: Empty response. There are no subscribers listening to that message ("report.*")`

Frontend must assume partial outage is possible and keep pages usable.

---

## 2) Standard Error Strategy

Map backend failures into deterministic UI errors:

- `NO_SUBSCRIBER`:
  - Detect message containing: `There are no subscribers listening`
  - Show service unavailable card:
    - title: `Reports service unavailable`
    - body: `Please retry in a moment.`
    - include request ID
    - actions: `Retry`, `Contact support`
- `VALIDATION_ERROR`:
  - Show input correction guidance (not generic server error)
- `FORBIDDEN`/403:
  - fallback to personal scope if user is in all-users mode
- unknown:
  - generic error banner + request ID

Never crash page-level rendering due to one failed widget.

---

## 3) API Client Guardrails (MUST)

Before any POST/PUT request:

- convert empty strings to `null` for UUID fields:
  - `teamId`
  - `targetUserId`
  - `userId` (if optional filter)
- trim strings
- remove `undefined` keys from payload

Example helper:

```ts
export function normalizeNullableUuid(value?: string | null): string | null {
  const v = (value ?? '').trim();
  return v.length ? v : null;
}
```

---

## 4) Endpoint Contract Matrix

## Team Dashboard (`/admin/team-dashboard`)

- `GET /v1/reports/team-benchmark`
  - query: `startDate`, `endDate`, optional `teamId`, `period`
  - backend shape:
    - `{ teamAverage, percentile, ranking: [{ userId, score }] }`
  - UI adaptation:
    - build cards/list from `ranking`, show org/team aggregate from `teamAverage`

- `GET /v1/reports/analytics/advanced`
  - backend shape:
    - `{ trends, burnoutRisk, consistencyScore, bestWorkingHours }`
  - if your UI expects `{ totals, trend }`, map:
    - `trend = trends`
    - `totals.consistencyScore = consistencyScore`
    - `totals.burnoutRisk = burnoutRisk`

## Compliance Center (`/admin/compliance-center`)

- `GET /v1/reports/compliance/org`
  - backend shape:
    - `{ rows: [{ userId, reportDate, attendanceStatus, isLate, ... }] }`
  - if UI needs aggregated row per user (`presentDays/lateDays/absentDays/compliancePct`), aggregate client-side.

## Targets Management (`/admin/targets-management`)

- `GET /v1/reports/targets`
  - backend returns plain array, not paged object
  - adapt to:
    - `{ rows: array, meta: { total, page, limit } }` in frontend layer

- `POST /v1/reports/targets`
  - backend expects:
    - `id?`
    - `teamId?`
    - `targetUserId?`
    - `period?: 'day' | 'week'`
    - `expectedStoryPoints?`
    - `expectedTasks?`
    - `effectiveFrom?`
    - `effectiveTo?`
    - `isActive?`
  - do not send:
    - `scope`, `metric`, `value` (unless translated first)

## Reports & Export (`/admin/reports-export`)

- `GET /v1/reports/me`
- `GET /v1/reports/productivity/team/all` (manager/org-admin)
- `POST /v1/reports/export`
  - backend currently reads:
    - `format`, `reportType`, `startDate`, `endDate` (top-level)
  - if frontend has nested `params`, flatten before send
- `GET /v1/reports/export/:exportId`
- `GET /v1/reports/export/:exportId/download`

Export flow:

1. create export
2. poll status every 4s
3. when `status === ready`, call download URL endpoint
4. download blob/file URL

## Thresholds & Alerts (`/admin/threshold-alerts`)

- `GET /v1/reports/alerts?page=1&limit=100`
  - backend returns `{ data, meta }`
- `POST /v1/reports/thresholds`
  - backend expects:
    - `metricName` (required)
    - `warningThreshold?`
    - `criticalThreshold?`
    - `alertManager?`
    - `alertEmployee?`
    - `isActive?`
  - do not send `metric` without mapping to `metricName`
- `DELETE /v1/reports/thresholds/:id`

## Team Reports (`/admin/reports`)

- `GET /v1/reports/team/:teamId`
- `GET /v1/reports/productivity/team/all`
- `GET /v1/reports/comparison?userIds=a,b,c`
- `POST /v1/reports/export`

## KPI (`/admin/kpi`)

Current backend does **not** expose `/v1/reports/kpi/*` routes in gateway controller.

Frontend options:

- hide KPI page behind capability flag until routes exist
- or remap KPI UI to:
  - `GET /v1/reports/alerts`
  - `POST/PATCH/DELETE /v1/reports/thresholds`

---

## 5) Role-Based Fallback Rules

- For all-users endpoints (`/reports/productivity/team/all`, `/reports/team/*`, `/reports/compliance/org`):
  - if `403`, auto-fallback to personal endpoint `/reports/me`
  - show toast: `You can only view your own reports.`

---

## 6) Recommended Frontend State Model

Keep isolated states per widget:

- `reportsState`: `loading | ready | error`
- `targetsState`: `loading | ready | unavailable | error`
- `alertsState`: `loading | ready | unavailable | error`
- `exportState`: `idle | preparing | ready | failed`

Never couple all sections to a single request status.

---

## 7) Request Normalization Snippets

```ts
type TargetForm = {
  id?: string;
  teamId?: string;
  userId?: string; // UI field
  period?: 'day' | 'week';
  expectedStoryPoints?: number;
  expectedTasks?: number;
  effectiveFrom?: string;
  effectiveTo?: string;
  isActive?: boolean;
};

export function toUpsertTargetPayload(form: TargetForm) {
  return {
    id: form.id?.trim() || undefined,
    teamId: normalizeNullableUuid(form.teamId),
    targetUserId: normalizeNullableUuid(form.userId),
    period: form.period ?? 'day',
    expectedStoryPoints: form.expectedStoryPoints ?? undefined,
    expectedTasks: form.expectedTasks ?? undefined,
    effectiveFrom: form.effectiveFrom?.trim() || undefined,
    effectiveTo: form.effectiveTo?.trim() || undefined,
    isActive: form.isActive ?? true,
  };
}
```

```ts
type ThresholdForm = {
  metric?: string; // UI alias
  metricName?: string;
  warningThreshold?: number;
  criticalThreshold?: number;
  alertManager?: boolean;
  alertEmployee?: boolean;
  isActive?: boolean;
};

export function toThresholdPayload(form: ThresholdForm) {
  const metricName = (form.metricName ?? form.metric ?? '').trim();
  if (!metricName) throw new Error('metricName is required');
  return {
    metricName,
    warningThreshold: form.warningThreshold ?? undefined,
    criticalThreshold: form.criticalThreshold ?? undefined,
    alertManager: form.alertManager ?? true,
    alertEmployee: form.alertEmployee ?? false,
    isActive: form.isActive ?? true,
  };
}
```

---

## 8) Health Checks Before Enabling Report Screens

On app boot (admin area), run a lightweight probe:

- call `GET /v1/reports/me`
- optionally call `GET /v1/reports/alerts?limit=1`

If probe returns no-subscriber:

- set `reportsServiceAvailable = false`
- show maintenance card on all report pages
- suppress aggressive polling/export actions

---

## 9) Immediate Actions Checklist

- [ ] Frontend: map `metric -> metricName` before create threshold.
- [ ] Frontend: convert empty UUID strings to `null` before target upsert.
- [ ] Frontend: adapt response shapes for team benchmark / advanced analytics / targets list.
- [ ] Frontend: hide or remap `/reports/kpi/*` page until backend routes exist.
- [ ] Frontend: implement `NO_SUBSCRIBER` error mapping with retry + request ID.
- [ ] Backend ops: keep `report-svc` running; if it crashes, all reports endpoints fail.

