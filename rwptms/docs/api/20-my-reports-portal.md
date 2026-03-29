# My Reports (employee) & report APIs (admin)

Portal route example: **`/employee/reports`**. Base URL: **`/v1`**. All routes require **Bearer** auth.

See also: [Reports API reference](./08-reports.md), shared types in [`frontend-types.ts`](./frontend-types.ts) (`ReportsMeResponse`, `TaskPerformanceRow`, `ReportRangeQuery`).

---

## Employee — “My Reports” page

The UI loads **productivity + app usage** for the signed-in user, **per-task performance** for the same period, and can **queue an export**.

| Area | Method | Path | Query / body | Backend status |
|------|--------|------|----------------|----------------|
| Summary, charts, app widgets | **GET** | `/reports/me` | `period`, optional `startDate` / `endDate`, optional `timezone` | **Implemented** |
| Task performance table | **GET** | `/reports/tasks/performance` | Same as above | **Implemented** |
| Export | **POST** | `/reports/export` | Query: `startDate`, `endDate` (and optionally `period` / `timezone` if you extend the client); body: `{ format: 'pdf' \| 'csv' }` | **Implemented** (queued job; poll `GET /reports/export/:exportId`) |

### Query: `period` and dates

Supported **`period`** values (case-insensitive):

- `today` (default if nothing else applies)
- `this_week` — Monday → today in `timezone`
- `this_month` — first day of month → today in `timezone`
- `custom` — requires **`startDate`** and **`endDate`** (ISO dates `YYYY-MM-DD`)

Optional **`timezone`**: IANA string (e.g. `Africa/Cairo`). Used to compute “today” and week/month boundaries. Defaults to **UTC**.

When **`period`** is set to a non-custom value, **`startDate` / `endDate`** from the query are **not** required; the backend expands the range.  
`GET /reports/me` and related report-svc handlers use this resolution so calls like `?period=this_week` return data for the whole week (not only “today”).

### `GET /v1/reports/me` — response shape

Wrapper: `IApiResponse<ReportsMeResponse>`.

- **`productivityReports`**: daily rows from `productivity_reports` for the user + org in the date range. The UI often normalizes the first row or aggregates for cards (productivity %, active/idle time, tasks completed, efficiency, etc.).
- **`appUsageSummaries`**: rows from app usage summaries for the same range (pie / top apps). If the agent has not sent usage, this may be empty.

Empty arrays are valid when there is no data yet for the range.

### `GET /v1/reports/tasks/performance` — response shape

Wrapper: **`IApiResponse<TaskPerformanceRow[]>`** — the JSON **`data`** field is an **array** (not `{ rows: [...] }`).

Each item:

- **`task`**: `{ id, title, status, projectId, columnId }`
- **`efficiencyPct`**: `number | null` — if `estimatedHours > 0`, `min(100, round(actualHours/estimatedHours*100))`; if no estimate but positive actual hours, `100`; otherwise `null`.

Tasks included: assigned to the user, in projects returned by **`PROJECT.LIST`** for that user (same rules as “my projects”), not archived, and with **any** of: `completed_at` date, `updated_at` date, or `created_at` date in the inclusive range.

### Frontend notes (gaps / polish)

- **Metric card deltas** (“vs previous period”): not backed by a dedicated API; the UI may pass `delta={0}` until a comparison endpoint is added.
- **Hourly heatmap**: needs a timeline API (e.g. `GET /v1/reports/timeline/:userId` — **manager/admin today**; optional future **`GET /v1/reports/me/timeline`** for self-service) and wiring in the React page.
- **App helpers**: derive category/totals from **`appUsageSummaries`** returned by `GET /reports/me` (do not reference undefined `getMyApps`).

This page does **not** call **`GET /v1/tasks`**; task metrics for the table come only from **`/reports/tasks/performance`**.

---

## Admin / manager — related report APIs

Same **`ReportRangeQuery`** (`period`, `startDate`, `endDate`, `timezone`) applies where the gateway forwards query params to report-svc (e.g. org/team reports, comparison, app breakdown).

| Audience | Method | Path | Notes |
|----------|--------|------|--------|
| Manager / org_admin | GET | `/reports/user/:userId` | Same payload shape as `/reports/me`, different user |
| Manager / org_admin | GET | `/reports/tasks/performance?userId=<uuid>` | Same response as employee route; **elevated roles only** for `userId` ≠ self |
| Manager / org_admin | GET | `/reports/manager-dashboard` | Live team view |
| Manager / org_admin | GET | `/reports/team/:teamId`, `/reports/productivity/team/all` | Aggregates |
| org_admin | GET | `/reports/org`, `/reports/productivity/org` | Org-wide |
| Manager / org_admin | GET | `/reports/apps/:userId`, `/reports/timeline/:userId`, `/reports/comparison` | Drill-down (`period` / `timezone` forwarded where supported) |

---

## Local dev: `Cannot find module '@rwptms/shared'`

The library is declared as **`libs/shared/package.json`** (`name`: `@rwptms/shared`) and linked from the repo root via **`"@rwptms/shared": "file:libs/shared"`** in the root `package.json`. Runtime entry is **`libs/shared/runtime.js`**, which `require()`s **`dist/libs/shared/index.js`** using `__dirname` so resolution works whether Node follows the `node_modules/@rwptms/shared` symlink or not (plain `../../dist/...` in `main` breaks and becomes `node_modules/dist/...`).

1. From **`rwptms/`**, run **`pnpm install`** or **`npm install`** so `node_modules/@rwptms/shared` points at `libs/shared`.
2. Compile shared JS once: **`pnpm run build:shared`** or **`npx nest build shared`** (output: **`dist/libs/shared/index.js`**). The package `main` field targets that file.
3. Start any app: **`npx nest start auth-svc --watch`**, etc.

Legacy script **`scripts/link-shared.js`** only creates a fallback symlink to **`dist/libs/shared`** when the `file:` package is not used; it skips automatically if `libs/shared/package.json` is already linked.

---

## Changelog (backend)

- **`GET /v1/reports/tasks/performance`** added (gateway + report-svc + task-svc).
- **`period` / `timezone`** honored for **`GET /v1/reports/me`** and several other report-svc range queries via `reportPeriodToIsoDateRange` in `@rwptms/shared`.
