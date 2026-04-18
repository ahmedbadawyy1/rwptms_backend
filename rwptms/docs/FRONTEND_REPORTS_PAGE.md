# Reports & export page — frontend integration

This document maps the **taskio** “التقارير والتصدير / Reports and Export” UI to gateway APIs.  
**Base URL:** `{GATEWAY}/v1` (e.g. `https://api.example.com/v1`).  
**Auth:** every call needs `Authorization: Bearer <access_token>`.

Envelope: success responses are `{ success: true, data: T, request_id?: string }` unless noted.

---

## 1. Screen areas → APIs

| UI area | Purpose | Primary APIs |
|--------|---------|----------------|
| **Scope toggle** (“جميع المستخدمين” / “تقريري”) | All org vs my data | See §2 |
| **Main table** (User · Attendance · Compliance rate) | Rows for selected scope/dates | §3 |
| **Team dropdown** (“الفريق”) | List teams, filter data | §4 |
| **Export scheduling** (format PDF/CSV, period, dates, Schedule) | Queue file + poll + download | §5 |
| **Optional: user picker** (manager filters one employee) | Filter by `userId` | §3 |

---

## 2. Scope toggle → query mapping

| User selection | Meaning | Suggested APIs |
|----------------|---------|----------------|
| **My report** (`تقريري`) | Only the signed-in user | **Productivity:** `GET /reports/export-data?userId=<JWT sub>` (same as current user id). **Legacy my report:** `GET /reports/me?period=…&startDate=…&endDate=…&timezone=…` |
| **All users** (`جميع المستخدمين`) | Whole organization (managers) | **Productivity export JSON:** `GET /reports/export-data` with **no** `userId`. Requires manager/org role if you also enforce it in UI. |

**Note:** `userId` in query is the **employee to filter**, not the caller. The gateway sends it as `targetUserId` to the report service. Non-managers may only set `userId` to **their own** id.

---

## 3. Main table — data sources

You can drive the grid in two ways; pick one product-wise.

### A) **Productivity export (Taskio)** — recommended for “productivity + names”

`GET /reports/export-data`

**Query (all optional unless stated):**

| Param | Description |
|-------|----------------|
| `startDate`, `endDate` | `YYYY-MM-DD`. With `period=custom` use these; else backend derives range from `period` + `timezone`. |
| `period` | `today` \| `this_week` \| `this_month` \| `custom` (align with `ReportPeriodQuery` in `docs/api/frontend-types.ts`). |
| `timezone` | IANA zone for period boundaries (default UTC). |
| `userId` | Filter to **one employee** (UUID). Self or manager/org admin for others. |
| `teamId` | Filter to **one team** (UUID). **Managers / org admins / super admins only.** |

**Response `data` (shape):**

- `brand`: `"taskio"`
- `scope`: `{ mode: 'organization' \| 'team' \| 'employee', teamId, employeeUserId }` — show in UI chips.
- `summary`: `{ totalDailyRows, uniqueEmployees, averagePolicyScorePct, notes[] }`
- `rows[]`: each row has `displayName`, `email`, `reportDate`, `attendanceStatus`, scores, hours, `activeHours` / `idleHours`, `isLate`, `topApp`, etc.

**Mapping to your columns:**

| UI column | Field |
|-----------|--------|
| **User** | `displayName` (fallback email in payload) |
| **Attendance** | `attendanceStatus` |
| **Compliance rate** | Use `policyAdjustedProductivityScore` or `productivityPct` (%) as your “compliance / productivity” number, or rename column to “Policy score %” if more accurate. |

If the table is empty, verify dates, daily report generation (`POST /reports/me/generate-daily` or nightly job), and role filters (`403` if team filter without manager role).

### B) **Compliance-specific endpoints**

- `GET /reports/compliance/me` — signed-in user only; good for “My report” compliance-style rows.
- `GET /reports/compliance/org` — **`org_admin` only** (see Swagger). Not suitable for every manager screen unless you change backend roles.

Use **export-data** for a consistent manager table with names + team/user filters without org-admin-only restrictions.

---

## 4. Team dropdown

List teams for the org:

```http
GET /teams?page=1&limit=100
```

(Users controller — returns teams for `orgId` in the JWT.)

Use selected `team.id` as `teamId` on `GET /reports/export-data` and `POST /reports/export`.

---

## 5. Export scheduling (PDF / CSV)

Async pattern: **queue → poll status → get presigned URL → download**.

### 5.1 Queue

```http
POST /reports/export?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&period=…&timezone=…
Content-Type: application/json

{ "format": "pdf" }
```

Optional query (same as export-data):

- `userId` — one employee (self or manager).
- `teamId` — team scope (managers/admins).

Response: `{ data: { exportId: "<uuid>" } }`.

### 5.2 Poll until ready

```http
GET /reports/export/:exportId
```

Read `data.status`: `pending` → `generating` → `ready` | `failed`.

### 5.3 Download URL (S3 presigned)

```http
GET /reports/export/:exportId/download
```

Response: `{ data: { downloadUrl, format, expiresInSec } }`.  
**Browser:** `window.location = downloadUrl` or `<a href>` — URL is time-limited.  
**Fetch:** `GET` the `downloadUrl` binary as blob for “Save as…”.

### 5.4 Local dev script

`rwptms/scripts/download-productivity-report-pdf.sh` automates login → queue → poll → save → `open` (macOS).

---

## 6. Related reports APIs (optional widgets)

| Endpoint | Role / note |
|----------|-------------|
| `GET /reports/manager-dashboard` | Manager / org admin — dashboard cards. |
| `GET /reports/me` | Personal productivity + app usage summaries. |
| `POST /reports/me/generate-daily?date=YYYY-MM-DD` | Backfill a day for current user. |
| `GET /reports/tasks/performance` | Per-task efficiency; optional `userId` for managers. |
| `GET /reports/org` | **Org admin only** — raw org productivity. |

---

## 7. TypeScript types

See `docs/api/frontend-types.ts`:

- `ReportRangeQuery`, `ReportPeriodQuery`
- Extend with a dedicated interface for export-data body, e.g.:

```ts
export interface TaskioProductivityExportData {
  brand: 'taskio';
  organizationId: string;
  period: { startDate: string; endDate: string };
  generatedAtUtc: string;
  scope: {
    mode: 'organization' | 'team' | 'employee';
    teamId: string | null;
    employeeUserId: string | null;
  };
  summary: {
    totalDailyRows: number;
    uniqueEmployees: number;
    averagePolicyScorePct: number | null;
    notes: string[];
  };
  rows: Array<{
    reportDate: string;
    userId: string;
    displayName: string;
    email: string | null;
    attendanceStatus: string | null;
    policyAdjustedProductivityScore: string | null;
    productivityPct: string | null;
    totalWorkHours: string;
    activeHours: string;
    idleHours: string;
    scoreConfidence: string | null;
    isLate: boolean;
    topApp: string | null;
    // …see backend ProductivityExportRowJson for full list
  }>;
}
```

---

## 8. Error handling (UI)

| HTTP / code | Meaning |
|-------------|---------|
| `401` | Refresh token / re-login. |
| `403` | e.g. team filter without manager role, or viewing another user without permission. Show Arabic message: لا تملك صلاحية عرض هذا النطاق. |
| `404` | Wrong `exportId`. |
| Export `failed` | Storage or job error; suggest retry. |

---

## 9. Professional “Reports & Export” page (design + behavior)

Use this checklist so the screen feels **finished**, not only functional.

### Visual & layout

| Item | Recommendation |
|------|------------------|
| **Hierarchy** | One clear title block → **scope** (تقريري / جميع المستخدمين) → **data table** → **schedule export** card. Consistent spacing (8px grid). |
| **RTL** | `dir="rtl"` on the page shell; mirror paddings; chart/table libraries that support RTL or manual axis labels in Arabic. |
| **Table** | Sticky header, zebra or row hover, **numeric columns right-aligned**, dates `YYYY-MM-DD` or localized. Show **displayName** + optional email tooltip. |
| **Density** | Default “comfortable”; optional compact mode for power users. |
| **“Compliance rate”** | Map to **`policyAdjustedProductivityScore`** or **`productivityPct`**; show **%** and a subtle **color band** (e.g. green ≥70, amber 50–69, red &lt;50) — thresholds can be product-defined. |
| **Status “جاهز”** | Bind to **export job** state: only **green “ready”** when `GET /reports/export/:id` is `ready` and download available — not when the table is merely loaded. |

### States (required for a professional feel)

| State | UI |
|-------|-----|
| **Loading** | Skeleton rows or shimmer on the table; disable “Schedule” while submitting. |
| **Empty** | Illustration or icon + short Arabic: e.g. لا توجد بيانات في هذه الفترة — اختر نطاقاً أوسع أو تأكد من توليد التقارير اليومية. |
| **Error** | Inline alert or toast; map `403` to permission copy (see §8). |
| **Partial permissions** | If user cannot use team filter, **hide or disable** team dropdown with tooltip. |

### Data wiring (this page)

| UI control | API |
|------------|-----|
| Table | **`GET /v1/reports/export-data`** with same `period` / `startDate` / `endDate` / `timezone` as the form. |
| **تقريري** | Add **`userId=<JWT sub>`**. |
| **جميع المستخدمين** | Omit `userId` (managers see org; align with product policy). |
| **الفريق** | **`teamId`** on `export-data` (managers only). |
| **نوع التقرير** | Product mapping only — e.g. “Compliance Center” → same **`export-data`** row set (or switch to **`GET /reports/compliance/me`** for strict compliance-only views). |
| **جدولة** | **`POST /v1/reports/export`** + poll + **`download`** (see §5). |

### Optional upgrades (more “pro”)

- **Mini sparkline** in a column (7-day trend) using a second lightweight call or cached history.
- **Column picker** (show/hide idle hours, top app, etc.) from `export-data` row fields.
- **Last updated** timestamp from `data.generatedAtUtc`.
- **Export history** list (recent `exportId`s) if you persist client-side or add a future list endpoint.

---

## 10. Swagger

Interactive docs: `{GATEWAY}/api/docs` → **Reports** tag → `export-data`, `export`, etc.
