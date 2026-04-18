# Team Reports dashboard — professional UI & API guide

Route: **`/admin/reports`** (team productivity, trends, comparison, exports).  
**Auth:** `Authorization: Bearer <JWT>`. **Roles:** most endpoints require **manager** or **org admin** (see Swagger).

---

## 1. What “professional” means here

### UX / visual

| Area | Recommendation |
|------|------------------|
| **Layout** | Clear hierarchy: filters → KPI strip → charts → comparison table. Keep **RTL** (Arabic) with logical CSS (`dir="rtl"`), mirror chart axes if your library supports it. |
| **Loading** | Skeletons or shimmer on cards while fetching; avoid blank jumps. |
| **Empty state** | Short Arabic copy + CTA (“اختر فريقاً ونطاقاً زمنياً” / check daily report jobs), not only “لا توجد بيانات”. |
| **Errors** | Toast + `403` message when user lacks manager role. |
| **Exports** | Disable buttons until filters valid; show progress for async export job. |
| **Density** | Prefer **sparklines / small multiples** over one overcrowded chart. |

### Charts (suggested mapping)

| Card | Chart type | Data source (see §3) |
|------|------------|----------------------|
| **نظرة عامة على الفريق** | KPI cards + optional **area/line** (team avg score vs date) | Team report → aggregate `productivityReports` by day |
| **اتجاه متوسط الفريق** | **Line chart** — date on X, avg policy/productivity % on Y | Same series, possibly smoothed |
| **إنتاجية الفريق حسب الموظف** | **Horizontal bar** or ranked table | `breakdown` per `userId` (avg score or total tasks) |
| **مقارنة الموظفين** | **Grouped bar** or small multiples | `GET /reports/comparison` (max **5 users**) |

Use **Recharts**, **Chart.js**, or **ECharts** — all work with React/Vue; pick one design system and stick to it.

---

## 2. API base

- **Gateway:** `{GATEWAY}/v1`
- **Teams list:** `GET /teams?page=1&limit=100`
- **Report query params (shared):** `period`, `startDate`, `endDate`, `timezone` (see `ReportQueryDto`)

There is **no single** `/api/reports/team-summary` in this codebase — use the endpoints below instead.

---

## 3. Endpoints by screen area

### A) Team dropdown (e.g. “Engineering”, “كل الفرق”)

```http
GET /v1/teams?page=1&limit=100
```

Use `id` + `name` for the select. For **“all teams”** behavior, either:

- call **`GET /v1/reports/productivity/team/all`** (org-wide productivity for the date range), or  
- show an extra option “all” and use that route when selected.

### B) One team — main payload for charts (overview, trend, by employee)

```http
GET /v1/reports/team/:teamId?period=today&timezone=Asia/Riyadh
```

(Or `this_week` / `this_month` / `custom` + `startDate` + `endDate`.)

**Response (conceptually):**

- `productivityReports` — daily rows for all members in the team in range  
- `appUsageSummaries` — app usage rows  
- **`breakdown`** — `{ userId, reports[], summaries[] }[]` → use for **per-employee** charts/tables  

**Frontend work:** compute:

- **Team overview KPIs:** e.g. avg of `policyAdjustedProductivityScore` / `productivityPct` over rows, total tasks, headcount.  
- **Trend:** group `productivityReports` by `reportDate`, average score per day.  
- **By employee:** group by `userId`, aggregate avg score / total hours; join **display names** via `GET /v1/users` or resolve in UI from cached user list.

### C) All teams / org-wide (when dropdown = “all”)

```http
GET /v1/reports/productivity/team/all?period=…&timezone=…
```

Returns org-level `productivityReports`, `aggregates` (by date), etc. Use for org-wide dashboard variant.

### D) Compare **employees** (up to 5)

```http
GET /v1/reports/comparison?userIds=<uuid1>,<uuid2>,<uuid3>&period=…&timezone=…
```

**Note:** `userIds` is **comma-separated**, max **5** in practice for readable UI.  
Response: `comparison[]` with `userId`, `productivityReports`, `appUsageSummaries` per user.

Populate picker from **`GET /v1/users`** (or team members via **`LIST_USERS` semantics** — your portal likely has a users list endpoint under `/v1/users`).

### E) Compare **teams** (not a single backend “team vs team” endpoint)

The API compares **users**, not team IDs. Options:

1. **Client-side:** For team A vs team B, call  
   `GET /v1/reports/team/:teamIdA` and `GET /v1/reports/team/:teamIdB` **in parallel**, then compute two KPI series (avg score by day) and render a **dual line chart** or grouped bars.  
2. **Aggregate export:** Use **`GET /v1/reports/export-data?teamId=…`** twice and compare summaries in UI (heavier).

### F) Export CSV / PDF

```http
POST /v1/reports/export?startDate=…&endDate=…&teamId=…
Content-Type: application/json
{ "format": "csv" | "pdf" }
```

Then: `GET /v1/reports/export/:exportId` → when `ready` → `GET /v1/reports/export/:exportId/download` (presigned URL).

### G) Optional extras

| Endpoint | Use |
|----------|-----|
| `GET /v1/reports/team-benchmark?teamId=…` | Percentile / team average context |
| `GET /v1/reports/manager-dashboard` | Broader org snapshot (different shape; optional widget) |

---

## 4. “Professional report system” checklist

1. **Data:** Ensure **daily productivity rows** exist for the range (nightly job or `POST /v1/reports/me/generate-daily` in dev).  
2. **Scope:** Team filter drives **`/reports/team/:id`**; “all teams” uses **`productivity/team/all`**.  
3. **Comparison:** Users → **`/reports/comparison`**; teams → **two team calls** + merge in UI.  
4. **Exports:** Same filters as table → **`POST /export`** with `teamId` / dates.  
5. **Consistency:** Same `period` + `timezone` for every widget on the page (one React Query key / one store).  

---

## 5. Reference docs

- `docs/FRONTEND_REPORTS_PAGE.md` — export-data, scheduling, Taskio table.  
- `docs/api/frontend-types.ts` — `ReportRangeQuery`, export types.  
- Swagger: `{GATEWAY}/api/docs` → **Reports** tag.
