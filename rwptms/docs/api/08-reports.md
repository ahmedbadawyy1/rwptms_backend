# Reports API — Request & Response Models

Base path: **`/v1/reports`**. **Auth:** Bearer required.

**Employee dashboard (today + 7-day productivity, not under `/reports`):** [Employee dashboard portal](./19-employee-dashboard-portal.md) — **`GET /v1/dashboard/employee`**.

---

## GET /v1/reports/me

**Query:** `period?` (`today` | `this_week` | `this_month` | `custom`), `startDate?`, `endDate?` (required for `custom`), `timezone?` (IANA, default UTC).

**Response:** `IApiResponse<{ productivityReports, appUsageSummaries }>`  
e.g. `{ userId, period, totalHours, activeHours, productivityScore, appBreakdown, ... }`

**Note:** When `period` is not `custom`, the server expands to calendar dates in `timezone` (week starts Monday). See [My Reports portal](./20-my-reports-portal.md).

---

## GET /v1/reports/tasks/performance

**Query:** Same as `/reports/me` (`period`, optional `startDate`/`endDate`, `timezone`).  
Optional **`userId`**: another user’s tasks — **only** for `manager`, `org_admin`, or `super_admin`; employees omit it (defaults to self).

**Response:** `IApiResponse<TaskPerformanceRow[]>` — `data` is an array of `{ task: { id, title, status, projectId, columnId }, efficiencyPct: number | null }`.

Used by the employee **My Reports** task table. See [My Reports portal](./20-my-reports-portal.md).

---

## GET /v1/reports/user/:userId

**Query:** `startDate?`, `endDate?`. **Roles:** manager or org_admin.

**Response:** `IApiResponse<ProductivityReport>`

---

## GET /v1/reports/productivity/team/all

**Query:** `startDate?`, `endDate?`, `period?` (e.g. `this_week`). **Roles:** manager or org_admin.

**Response:** `IApiResponse<OrgReport>` — org-level productivity (all teams).

---

## GET /v1/reports/team/:teamId

**Query:** `startDate?`, `endDate?`. **Roles:** manager or org_admin.

**Response:** `IApiResponse<TeamReport>` (aggregate or list of user reports).

---

## GET /v1/reports/org

**Query:** `startDate?`, `endDate?`. **Roles:** org_admin.

**Response:** `IApiResponse<OrgReport>`

---

## GET /v1/reports/productivity/org

**Query:** `startDate?`, `endDate?`. **Roles:** org_admin.

**Response:** `IApiResponse<OrgReport>` — alias for GET /v1/reports/org.

---

## GET /v1/reports/apps/:userId

**Query:** `startDate?`, `endDate?`. **Roles:** manager or org_admin.

App usage breakdown for one user. **:userId** — target user UUID.

**Response:** `IApiResponse<AppUsageBreakdown>`  
e.g. `{ userId, startDate, endDate, breakdown: [{ appName, category, totalMinutes, percentage }, ...] }`

---

## GET /v1/reports/timeline/:userId

**Query:** `date?`. **Roles:** manager or org_admin.

Full-day activity timeline for a user. **:userId** — target user UUID.

**Response:** `IApiResponse<ActivityTimeline>` — activity by hour.

---

## GET /v1/reports/comparison

**Query:** `startDate?`, `endDate?`, `userIds?` (comma-separated user UUIDs). **Roles:** manager or org_admin.

**Response:** `IApiResponse<ComparisonReport>` — side-by-side comparison of multiple employees.

---

## GET /v1/reports/manager-dashboard

**Query:** `startDate?`, `endDate?`, `teamId?`, `period?`, `userId?`, `timezone?` (IANA, for live productivity / “today” alignment). **Roles:** manager or org_admin.

Each **`employees[]`** item may include **`activeTabUrl`** (from the latest heartbeat when the agent sends it).

Used by the **Live Team Dashboard**; see [Live Team Dashboard](./12-live-team-dashboard.md) for the full frontend contract (including portal path alias `/dashboard/manager`).

**Response:** `IApiResponse<ManagerDashboard>` — dashboard data (target shape includes `employees`, KPI `alerts`, aggregates, `topPerformers`; evolve report-svc to match).

---

## POST /v1/reports/export

**Query:** `startDate?`, `endDate?`. **Body:** `{ format?: string }` (e.g. csv, xlsx).

Queue an export job. **Not** GET — use POST.

**Response:** `IApiResponse<{ exportId?: string; status?: string }>`

---

## GET /v1/reports/export/:exportId

Get export status (and download URL when ready). Note: path is **export** (singular), not **exports**.

**Response:** `IApiResponse<{ status: string; downloadUrl?: string }>`

---

## GET /v1/reports/alerts

**Query:** `page?`, `limit?`. **Roles:** manager or org_admin.

**Response:** `IApiResponse<Alert[]>` — paginated KPI alerts.

---

## POST /v1/reports/thresholds

**Body:** threshold payload. **Roles:** org_admin.

**Response:** `IApiResponse<Threshold>`

---

## PATCH /v1/reports/thresholds/:id

**Body:** partial threshold. **Roles:** org_admin.

**Response:** `IApiResponse<Threshold>`

---

## DELETE /v1/reports/thresholds/:id

**Roles:** org_admin.

**Response:** success
