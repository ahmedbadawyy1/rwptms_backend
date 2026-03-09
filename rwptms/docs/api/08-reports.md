# Reports API — Request & Response Models

Base path: **`/v1/reports`**. **Auth:** Bearer required.

---

## GET /v1/reports/me

**Query:** `startDate?`, `endDate?` (date range for report).

**Response:** `IApiResponse<ProductivityReport>`  
e.g. `{ userId, period, totalHours, activeHours, productivityScore, appBreakdown, ... }`

---

## GET /v1/reports/user/:userId

**Query:** `startDate?`, `endDate?`. **Roles:** manager or admin.

**Response:** `IApiResponse<ProductivityReport>`

---

## GET /v1/reports/team/:teamId

**Query:** `startDate?`, `endDate?`. **Roles:** manager or admin.

**Response:** `IApiResponse<TeamReport>` (aggregate or list of user reports).

---

## GET /v1/reports/org

**Query:** `startDate?`, `endDate?`. **Roles:** org_admin.

**Response:** `IApiResponse<OrgReport>`

---

## GET /v1/reports/app-usage

**Query:** `userId?`, `startDate?`, `endDate?`, `category?`.

**Response:** `IApiResponse<AppUsageBreakdown[]>`  
e.g. `[{ appName, category, totalMinutes, percentage }, ...]`

---

## GET /v1/reports/export

**Query:** `format?` (e.g. csv, xlsx), `startDate?`, `endDate?`, `userId?`.

**Response:** `IApiResponse<{ exportId: string; status: string }>` or file download.

---

## GET /v1/reports/exports/:exportId/status

**Response:** `IApiResponse<{ status: string; downloadUrl?: string }>`

---

## Alerts / thresholds (if implemented)

**GET /v1/reports/alerts** — list KPI alerts.  
**POST /v1/reports/thresholds** — create threshold.  
**PATCH /v1/reports/thresholds/:id** — update.  
**DELETE /v1/reports/thresholds/:id** — delete.
