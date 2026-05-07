# Reports & Tasks — Frontend Integration Guide (Admin + Employee)

> Single, end-to-end frontend specification for the Reports + Tasks system.
>
> Covers: **Admin / Org-Admin pages** (Reports & Export, Thresholds & Alerts, Team Reports) and **Employee pages** (My Productivity, My Reports). Uses the new backend APIs (`/v1/tasks/stats`, `/v1/reports/me` with `taskSummary`, `/v1/reports/drilldown`, `/v1/reports/export-data` with split metrics).
>
> Base URL: `{GATEWAY}/v1`. All calls require `Authorization: Bearer <access_token>`. Envelope: `{ success: true, data: T, request_id?: string }` (or `{ success: false, error: { message, statusCode } }` on errors).

---

## 0. Cross-cutting rules (read first)

These apply to **every** page in this doc. Without them, fairness/UX guarantees break.

### 0.1 Timezone
- The user's profile timezone (or browser-detected IANA zone) **must** be sent on every reports/tasks call as `timezone=Africa/Cairo` (etc.).
- The backend uses it to compute **calendar-day boundaries** (e.g. "today", "this week"). If you skip it, the data shifts by hours and graphs misalign.
- Show the active timezone next to the date filter ("Times shown in *Africa/Cairo*").

### 0.2 Date semantics
- `startDate` and `endDate` are **inclusive ISO dates** (`YYYY-MM-DD`), interpreted as calendar days in `timezone`.
- Period presets (`today`, `this_week`, `this_month`) are server-derived; do **not** compute them on the client.
- For `custom`, send both `startDate` and `endDate`.

### 0.3 Unified states (every chart / card / table)
Every data-bound widget must support 4 states:

| State | When | What to render |
|---|---|---|
| **loading** | request in flight | skeleton (no spinners over data) |
| **error** | non-2xx OR `success:false` | inline alert with `error.message` + Retry; never blank |
| **empty** | 200 but `data` is `[]` / `null` / all-zero | "No data for this period" + helpful next-step CTA |
| **fallback** | `taskSummaryError === 'unavailable'` (or similar) | small **"Temporarily unavailable"** banner; **don't** crash the page |

### 0.4 Caching & retries
- Backend already caches `/tasks/stats` and `/reports/me` (~10 min). On the client, use **stale-while-revalidate** (React Query / SWR) with `staleTime: 60s`, `cacheTime: 5min`.
- Retry policy: max 2 retries, only on 5xx / network errors. **Never** retry 4xx.
- De-duplicate concurrent calls with the same key.

### 0.5 RBAC display rules
- Read role from JWT (`role` claim). Hide entire pages/cards when role is insufficient — don't rely only on the backend 403.
- `EMPLOYEE` → My Productivity, My Reports.
- `MANAGER` → above + Team Reports + Drill-down.
- `ORG_ADMIN` / `SUPER_ADMIN` → above + Reports & Export + Thresholds & Alerts.

### 0.6 Number formatting (consistency = trust)
- Productivity score: 1 decimal (`72.4`). Show **"N/A"** when `productivityScoreValue === null` (exempt day) — never `0`.
- Compliance %: integer with `%` (`100%`). Always show, even on exempt days.
- Hours: `H:MM` (e.g. `9:48`); secs → hrs only at the leaves.
- Efficiency: `0.84` ratio **or** `84%`. Pick one site-wide and stick with it.
- Deltas: signed with arrow (`+33% ▲`, `-12% ▼`); zero shows `—`.

### 0.7 Accessibility
- Keyboard: Tab to all controls; Enter triggers default action.
- ARIA: charts get `role="img"` + textual `aria-label` summary ("Productivity 72%, active 6h, idle 2h").
- Color: never communicate *only* via color (status + icon + text).
- RTL: app already supports it; ensure dates and charts mirror correctly.

---

## 1. API map (one place)

### New / modified endpoints

| Method | Path | Who | Purpose |
|---|---|---|---|
| **GET** | `/v1/tasks/stats` | self / manager+ | Range-level task KPIs (assigned-to). Powers "tasks summary" card. |
| **GET** | `/v1/reports/me` | self | Daily productivity + app usage **+ `taskSummary`** for the period. |
| **GET** | `/v1/reports/drilldown` | manager+ | One user, one day — explainability payload (productivity row, top apps, day task summary, components, fairness flags). |
| **GET** | `/v1/reports/export-data` | self / manager+ | Split-metric bundle (`attendanceCompliancePct`, `productivityScoreValue`/`Label`, `attendanceSummary`, `productivitySummary`). |

### Existing endpoints used here

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/v1/reports/tasks/performance` | Per-task performance rows for "My Reports" task table. |
| `GET` | `/v1/reports/explain-score` | Score explanation (factors). |
| `POST` | `/v1/reports/me/generate-daily` | Manual rebuild of yesterday for the signed-in user (dev/test). |
| `GET` | `/v1/reports/manager-dashboard` | Live team status (heartbeat, currentApp). |
| `GET` | `/v1/reports/team/:teamId` | Team aggregate. |
| `GET` | `/v1/reports/comparison?userIds=` | Compare up to N employees. |
| `GET` | `/v1/reports/timeline/:userId?date=` | Hour-by-hour timeline. |
| `GET` | `/v1/reports/apps/:userId` | App usage breakdown. |
| `POST` | `/v1/reports/export` | Queue PDF/CSV export (returns `exportId`). |
| `GET` | `/v1/reports/export/:exportId` | Poll status. |
| `GET` | `/v1/reports/export/:exportId/download` | Signed download URL. |
| `GET` | `/v1/reports/alerts` | List triggered KPI alerts. |
| `GET/POST/PATCH/DELETE` | `/v1/reports/thresholds` | KPI threshold CRUD (org admin). |

### Request/response examples
Live, machine-checked examples are in **Swagger UI** at `{GATEWAY}/api/docs`. Use the *Try it out* button — every endpoint above ships with a 200 example body.

---

## 2. Admin pages

### 2.1 Reports & Export — `/admin/reports-export`

> Screenshot: scope toggle (My report / All users), data table (Date · User · Attendance · Compliance %), Queue export panel.

#### Information architecture (recommended)

```
[ Page header: title + breadcrumbs ]
[ Scope toggle ]   [ Filters: Team · Date range · Timezone ]   [ "Export PDF" / "Export CSV" buttons (top-right) ]
[ KPI strip: 4 small cards from /export-data productivitySummary + attendanceSummary ]
[ Tabs:  Attendance compliance  |  Productivity score  ]   ← split, fair view
   ├─ Attendance compliance tab → table with attendance columns
   └─ Productivity score tab    → table with productivity columns
[ Queue export card (existing) ]
```

#### Why split into two tabs (the fairness rule)
Mixing attendance + productivity in one row encourages unfair comparisons (you punish someone on approved leave for "0% productivity"). The new bundle gives both signals separately:

- **Attendance compliance** — was the person *expected* to work and did they? Always meaningful.
- **Productivity score** — only meaningful when the day is **not** exempt. Show `"N/A"` for exempt rows.

#### KPI strip (4 cards)
Source: `GET /v1/reports/export-data?startDate&endDate&timezone[&teamId][&userId]`.

| Card | Field | Format |
|---|---|---|
| Compliance avg | `attendanceSummary.complianceAvgPct` | `%` integer |
| Avg productivity (excl. exempt) | `productivitySummary.avgScore` | `72.4` |
| Low-confidence days | `productivitySummary.lowConfidenceRatePct` | `%` |
| Exempt days excluded | `productivitySummary.excludedExemptDays` | integer + tooltip "leave / holidays / off-day excluded from average" |

#### Tab A — Attendance compliance table
Columns: `User | Date | Status (chip) | Late? | Compliance %`.
- Bind to `rows[]`; show `attendanceCompliancePct` even when `attendanceExempt: true`.
- Status chip colors: `present` green, `late` amber, `absent` red, `leave` blue, `holiday` purple, `off_day` grey.

#### Tab B — Productivity score table
Columns: `User | Date | Productivity (label) | Active hrs | Idle hrs | Tasks completed | Confidence`.
- Render `productivityScoreLabel` (already `"N/A"` for exempt days). **Don't** show 0%.
- Confidence chip uses `scoreConfidence` (`high`, `med`, `low`, `n/a`).
- Click row → opens **Drill-down drawer** (see 2.4).

#### Filters
- **Scope toggle** ("My report" / "All users"). My report ⇒ send `userId=<JWT sub>`; All users ⇒ omit.
- **Team dropdown** ⇒ `teamId=<uuid>`. Managers/org admins only.
- **Date range** ⇒ `period` preset OR `custom` with `startDate`/`endDate`.
- **Timezone** ⇒ default to user's profile TZ; let admins override.

#### Empty state (matches current screenshot)
> **Title:** "No data for this period"
> **Body:** "Try a wider date range, pick another scope, or ensure daily productivity rows exist (scheduled jobs run at 23:50)."
> **CTA:** _Generate yesterday now_ (dev only) → `POST /v1/reports/me/generate-daily`.

#### Queue export panel
1. User picks **format** (`pdf`/`csv`), **period**, **dates**, optional **team**.
2. `POST /v1/reports/export` body `{ format }` + same query → returns `{ exportId }`.
3. Poll `GET /v1/reports/export/:exportId` every **2s** (max 90s, then back off to 10s):
   - `pending` / `generating` → keep polling.
   - `ready` → call `GET /v1/reports/export/:exportId/download?disposition=...` and use the returned `downloadUrl` (see "Preview vs Download" below).
   - `failed` → toast error + Retry.
4. Files **expire after 24h** (cron deletes at 03:00). Re-queue if older.

#### Preview in browser vs Download (one endpoint, two modes)

`GET /v1/reports/export/:exportId/download` accepts a `disposition` query param:

| `disposition` | What S3 returns | What the browser does | Use case |
|---|---|---|---|
| `inline` | `Content-Disposition: inline; filename="..."` + `Content-Type: application/pdf` | Renders the PDF in the **built-in viewer** (Chrome/Safari/Firefox/Edge all have one) | "Preview" button → opens in a new tab or embedded in an `<iframe>` |
| `attachment` (default) | `Content-Disposition: attachment; filename="..."` | Saves the file to disk | "Download PDF/CSV" button |

Response shape (same in both modes — only the URL differs):

```ts
type ExportDownloadResponse = {
  exportId: string;
  format: 'pdf' | 'csv';
  filename: string;          // e.g. taskio-productivity-a3a1f1c0.pdf
  contentType: string;       // e.g. application/pdf
  disposition: 'inline' | 'attachment';
  downloadUrl: string;       // pre-signed S3 URL, valid for 24h
  expiresInSec: number;      // 86400
};
```

#### Drop-in FE snippets

```ts
// 1) Preview (open in a new tab — browser's built-in PDF viewer renders it)
async function previewExport(exportId: string) {
  const { downloadUrl } = await api.get<ExportDownloadResponse>(
    `/reports/export/${exportId}/download`,
    { params: { disposition: 'inline' } },
  );
  window.open(downloadUrl, '_blank', 'noopener,noreferrer');
}

// 2) Embed a preview inside the page (modal / split panel)
function ReportPreviewIframe({ exportId }: { exportId: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    api.get<ExportDownloadResponse>(`/reports/export/${exportId}/download`, {
      params: { disposition: 'inline' },
    }).then(d => setSrc(d.downloadUrl));
  }, [exportId]);
  if (!src) return <Skeleton h="700px" />;
  return (
    <iframe
      title="Productivity report"
      src={src}
      style={{ width: '100%', height: 700, border: 0 }}
      // Sandbox tip: allow same-origin + scripts so PDF viewer's toolbar works.
    />
  );
}

// 3) Force download (save to disk)
async function downloadExport(exportId: string) {
  const { downloadUrl, filename } = await api.get<ExportDownloadResponse>(
    `/reports/export/${exportId}/download`,
    { params: { disposition: 'attachment' } },
  );
  // Use a temporary <a download> so it survives popup blockers.
  const a = document.createElement('a');
  a.href = downloadUrl;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
```

#### "Queue → poll → preview/download" combined flow

```ts
async function queueAndOpen(format: 'pdf' | 'csv', mode: 'preview' | 'download', filters: ExportFilters) {
  const { exportId } = await api.post('/reports/export', { format }, { params: filters });

  // Poll: 2s × ~45 then 10s × ~30 (≈ 6 minutes max)
  let delay = 2000;
  for (let i = 0; i < 75; i++) {
    const job = await api.get(`/reports/export/${exportId}`);
    if (job.status === 'ready') {
      const dispo = mode === 'preview' ? 'inline' : 'attachment';
      const { downloadUrl, filename } = await api.get<ExportDownloadResponse>(
        `/reports/export/${exportId}/download`,
        { params: { disposition: dispo } },
      );
      if (mode === 'preview') {
        window.open(downloadUrl, '_blank', 'noopener,noreferrer');
      } else {
        const a = document.createElement('a');
        a.href = downloadUrl; a.download = filename; a.click();
      }
      return;
    }
    if (job.status === 'failed') throw new Error('Export failed');
    await sleep(delay);
    if (i > 20) delay = 10_000;
  }
  throw new Error('Export timed out');
}
```

#### UX recommendations
- Show **two buttons** on the export panel: **"Preview"** (eye icon, secondary) and **"Download"** (download icon, primary). Don't only offer one.
- After "Queue export" → show a small toast: "Generating… we'll open it when ready" — then auto-launch preview.
- For very large exports (>50MB or >5 min), suggest "Download" rather than "Preview" so the browser doesn't try to render an enormous file in-memory.
- If the user re-clicks Preview within 24h, you can call `/download` again with `disposition=inline` — the file is still in S3 and the URL is just regenerated. No need to re-queue.
- Files **expire after 24h**: if `/download` returns 404/400 for an old `exportId`, re-queue automatically with a confirmation toast.

#### What the PDF looks like (manager-facing brand)
The PDF is now a **branded productivity report**, not a debug dump. It contains, in order:
- **Branded header band** (deep indigo) with the embedded **Taskio logo** (no "Taskio" text mark — the logo is the brand mark) + period + scope + generated timestamp + page indicator.
- **KPI strip** with 4 cards: Compliance avg · Productivity avg · Low-confidence rate · Exempt days excluded.
- **Attendance breakdown** as colored pills (Present / Late / Absent / Leave / Holiday / Off).
- **Productivity distribution** mini-bar with `p10`, `p50`, `p90` markers (excludes exempt days).
- **Daily detail table** with a coloured header bar, status pills per row, zebra striping, and exempt rows shown muted with `Prod = "N/A"`.
- **Notes** (e.g. "averages exclude exempt days").
- **Footer** on every page: org id, "Confidential — for management use", and `Page X / Y`.

The PDF is fully byte-for-byte deterministic from the same `loadBundle()` data shown in the UI — what the manager sees on screen and what they download will match exactly.

#### State diagram (export)
```
idle → queue clicked → POST /export → POLLING(pending) → POLLING(generating)
                                  ↓                              ↓
                               failed (toast)                 ready → /download → open URL
```

---

### 2.2 Thresholds & Alerts — `/admin/threshold-alerts`

> Screenshot: 4 stat cards + tabs (Thresholds | Targets | Alerts) + threshold table.

#### Stat cards
| Card | Source | Notes |
|---|---|---|
| Active Thresholds | count where `isActive: true` from `/v1/reports/thresholds?limit=100` | Filter client-side. |
| Active Targets | productivity targets endpoint (existing — `/reports/productivity-targets`) | If unused, hide card. |
| Total Alerts | `meta.total` from `/v1/reports/alerts?page=1&limit=1` | One small request just for the count. |
| Critical Alerts | `/v1/reports/alerts?severity=critical&limit=1` | Same pattern. |

#### Thresholds tab
Table columns: `Metric · Warning · Critical · Alert manager · Status · actions (✏️ 🗑)`.

CRUD wiring:
- Create → `POST /v1/reports/thresholds` (modal form). Validate that `criticalThreshold ≤ warningThreshold` for "lower is better" metrics (idle %, overdue) and the opposite for "higher is better" (productivity %).
- Update → `PATCH /v1/reports/thresholds/:id`.
- Delete → `DELETE /v1/reports/thresholds/:id` with confirmation.

#### Alerts tab
- Table from `/v1/reports/alerts?page=&limit=`.
- Each row links to **drill-down drawer** for that user+day so admins can see *why* it triggered.

#### Fairness contract (very important to surface in UI)
The backend now **suppresses** productivity alerts on exempt days and on low-confidence days. Add a small footer note on this page:
> "Productivity-based alerts are not raised on holidays, leave, off-days, or low-confidence days. Attendance alerts are evaluated independently."

---

### 2.3 Team Reports — `/admin/reports`

> Screenshot: filters (Teams + Today/This Week/This Month/Custom), 4 KPI cards, Team overview, Team average over time, Productivity by employee, Employee comparison.

#### Layout
```
[ Filters: Team dropdown · Period chips ]               [ Export PDF ] [ Export CSV ]
[ KPI strip: Avg productivity · Team size · Total active hrs · Days with trend ]
[ Team overview chart (line/area, productivity by day) ]
[ Team average over time (line) ]
[ Productivity by employee (bar, sorted desc) ]   → click bar = drill-down
[ Employee comparison (multi-select up to 5, line per user) ]
```

#### Data binding

| Section | API | Notes |
|---|---|---|
| KPI strip | `GET /v1/reports/team/:teamId?period&timezone` | Or fall back to `/v1/reports/manager-dashboard` for *today* card. |
| Team overview / average over time | Same `/team/:teamId` daily series | If returned grouped by date. |
| Productivity by employee | Same response or `/v1/reports/comparison?userIds=` | Sort desc; cap labels to 16 chars + tooltip. |
| Employee comparison | `GET /v1/reports/comparison?userIds=u1,u2,u3` | UI: searchable multi-select, max 5. |
| **Row click → drill-down** | `GET /v1/reports/drilldown?userId=<id>&date=<row.date>&timezone=<tz>` | See 2.4. |

#### Empty / "no data" state
Match the current screenshot copy ("Choose a team and date range above…") but make sure the chart skeleton renders so the page isn't a blank wall.

#### "Avg productivity 0%" pitfall
If a team has only exempt days in the range, you'd otherwise show `0%`. Use the **`productivitySummary.avgScore`** field which already excludes exempt days, OR compute on the client with the same rule. Show "—" instead of "0%" when the denominator (non-exempt days) is 0.

---

### 2.4 Drill-down drawer (admin reusable)

> Triggered from any user×date click in 2.1 or 2.3.

Endpoint: `GET /v1/reports/drilldown?userId=&date=&timezone=` (manager+ only).

#### Drawer layout
```
[ Header: user avatar + name + date + timezone ]
[ Two big cards side by side ]
   • Attendance compliance:  attendanceCompliancePct + status chip  (always shown)
   • Productivity score:     productivityScoreLabel ("72.4" or "N/A")  (greyed when exempt)
[ Score components stacked bar (active, focus, taskDelivery, idlePenalty) ]
[ Top apps (bar chart, top 5)  +  Day task summary card ]
[ Fairness & confidence section ]
   • Chips for fairnessFlags[]  (e.g. "low_data", "missing_estimates")
   • List confidenceReasons[] in plain language
[ Footer: "Open full report for this day" → opens user reports filtered to date ]
```

Bind exactly to:
- `productivityReport` (top header chips: status, confidence)
- `topApps[]` (limit 5, color by `appCategory`)
- `taskSummary` (5 numbers + a small `dataQuality` block)
- `explainability.components` (stacked bar — values 0..1)
- `explainability.fairnessFlags`, `explainability.confidenceReasons`

If `productivityScoreValue === null` ⇒ show a banner inside the drawer:
> "This day is exempt (e.g. leave / holiday). Productivity score is not computed; attendance compliance is shown above."

---

## 3. Employee pages

### 3.1 My Reports — `/employee/reports`

> Screenshot: Reporting period chips, 4 KPI cards (Productivity, Active hours, Tasks completed, **Efficiency**), Active vs Idle, Productivity History, App breakdown, Top apps, Hourly heatmap, Task performance table, Export buttons.

#### Single-call fetch strategy (recommended)
On page load, run **3 calls in parallel**:

1. `GET /v1/reports/me?period=<chip>&timezone=<tz>`
2. `GET /v1/reports/tasks/performance?period=<chip>&timezone=<tz>`
3. *(optional, if you want hourly timeline)* `GET /v1/reports/timeline/<self>?date=<today>`

The first call's `data` already contains:
- `productivityReports[]` (daily rows)
- `appUsageSummaries[]` (app totals)
- **`taskSummary`** (range-level task KPIs — new)
- **`taskSummaryError`** (string or `null` — new)

#### KPI cards binding

| Card | Source | Formula |
|---|---|---|
| Productivity score | `productivityReports[].policyAdjustedProductivityScore` (avg over rows) | Round 0 dp, append `%`. **Show "—" if all rows exempt or empty.** |
| Active hours | sum `productivityReports[].activeSecs` / 3600 | Format `H:MM`. |
| Tasks completed | `taskSummary.tasksCompleted` | If `taskSummaryError` ⇒ show `—` + tooltip "Temporarily unavailable". |
| Efficiency | `taskSummary.efficiency` | `(value × 100).toFixed(0) + "%"`. If `null` or `taskSummaryError` ⇒ `—`. |

> **Important** — the `Efficiency` card in the screenshot currently shows `--`. Once `taskSummary.efficiency` is populated by the new endpoint, it will fill automatically.

#### Charts

| Chart | Data |
|---|---|
| Active vs Idle Time (bar/stacked) | `productivityReports[].activeSecs` / `idleSecs` per day |
| Productivity History (line) | `productivityReports[].policyAdjustedProductivityScore` per day; gaps for exempt days |
| App category breakdown (donut) | `appUsageSummaries[]` grouped by `appCategory` |
| Top apps (horizontal bar) | `appUsageSummaries[]` sorted by `totalSecs` desc, top 6 |
| Hourly activity heatmap | `/reports/timeline/<self>?date=` per-hour active seconds |

#### Task performance table (existing)
Columns: `Task title · Project · Status · Estimated · Actual · Efficiency`.
- Source: `GET /v1/reports/tasks/performance` (returns array directly under `data`).
- Estimated/Actual show `--` when null. Efficiency `0%` already happens for `null/0` estimates — this is expected, but make the cell clickable with a tooltip: "No estimate set; efficiency cannot be computed".

#### Export buttons (top-right + bottom)
Same flow as Admin Reports & Export §2.1 — `POST /v1/reports/export` then poll. Files are user-scoped automatically.

#### Period chips
- Chips: `Today · This Week · This Month · Custom · Daily · Weekly · Monthly`.
- The first 4 set `period` (server-derived). The latter 3 are *bucket* sizes for the charts (client-side groupby of `productivityReports`).
- Show the **active timezone** under the chips: "Range uses **Africa/Cairo**". Currently the screenshot says "Range uses UTC" — update the call to send the user's profile timezone.

#### Empty / fallback / error UX

| Scenario | UI |
|---|---|
| `productivityReports: []` | KPI cards show `—`; charts show "No activity yet" with CTA "Start a work session". |
| `taskSummaryError: 'unavailable'` | KPI cards Tasks completed + Efficiency show `—` and a small banner: "Task summary temporarily unavailable. Other metrics are accurate." |
| 401 | redirect to login. |
| 403 | "You don't have access to this report." (shouldn't happen on `/me`). |
| 5xx | inline error + retry button. |

---

### 3.2 My Productivity — `/employee/productivity`

> Screenshot currently shows `NOT_FOUND — The reporting service is temporarily unavailable…`. That means the page is calling an endpoint with **no backend handler**. Replace with the working endpoints below.

#### Recommended layout
```
[ Header: title + Explain score chip + Confidence chip ]
[ Date range (Start / End, defaults to today) ]
[ Two big cards: Explain score (donut)  |  Advanced analytics (consistency / burnout) ]
[ Score factors (list) — what's pushing the score up/down ]
[ Daily timeline mini-chart ]
```

#### Wiring

| Card | API | Field |
|---|---|---|
| Explain score (numeric + donut) | `GET /v1/reports/explain-score?date=<YYYY-MM-DD>` | `data.score` (0..100, **`null` when `hasData: false`**) |
| Confidence chip | same | `data.confidence` (`high` / `medium` / `low` / `n/a`) |
| Fairness flags chips | same | `data.fairnessFlags[]` (top-level) |
| Score factors list / donut | same | `data.factors[]` — flat array `[{ key, label, valuePct, isPenalty? }]` |
| Advanced analytics — Trends / Consistency / Burnout | `GET /v1/reports/analytics/advanced?period=this_month&timezone=<tz>` | `data.hasData`, `trends[]`, `consistencyScore`, `burnoutRisk` |

#### `GET /v1/reports/explain-score` — final response shape

```ts
type ExplainScoreResponse = {
  date: string;                       // YYYY-MM-DD
  hasData: boolean;                   // false when no productivity row exists yet
  reason: null | 'no_report_for_date';
  score: number | null;               // null when hasData=false
  confidence: 'high' | 'medium' | 'low' | 'n/a';
  confidenceReasons: string[];
  fairnessFlags: string[];            // hoisted to top level
  requiresHumanReview: boolean;
  factors: Array<{
    key: 'active' | 'focus' | 'task_efficiency' | 'idle_penalty';
    label: string;
    valuePct: number;                 // 0..100
    isPenalty?: boolean;              // true for idle_penalty (subtract from score)
  }>;
  explanation: null | {               // detailed object kept for back-compat / advanced views
    activePct: number;
    focusPct: number;
    taskEfficiencyPct: number;
    idlePenaltyPct: number;
    storyPointsCompleted: number;
    expectedStoryPoints: number;
    overtimeSecs: number;
    target: { id: string; period: string; expectedStoryPoints: number; expectedTasks: number; storyPointsPerformancePct: number | null; tasksPerformancePct: number | null } | null;
    policySnapshot: Record<string, unknown>;
    fairnessFlags: string[];          // duplicate of top-level for back-compat
  };
  text: string;                       // human-readable one-liner summary
};
```

#### `GET /v1/reports/analytics/advanced` — final response shape

```ts
type AdvancedAnalyticsResponse = {
  hasData: boolean;
  reason: null | 'no_reports_in_range';
  trends: Array<{ date: string; score: number; overtimeSecs: number }>;
  burnoutRisk: 'low' | 'medium' | 'high';
  consistencyScore: number;           // 0..100, never NaN
  bestWorkingHours: Array<{ label: string; confidence: string }>;
};
```

#### Fixing the previous `NaN` / `NOT_FOUND` bugs

- **`NOT_FOUND` is gone.** The backend no longer throws when there's no row for the date — it returns `200` with `hasData: false`. Render an empty card with the date picker still active. Old client code that relied on a try/catch must be updated:

  ```ts
  const r = await api.get<ExplainScoreResponse>('/reports/explain-score', { params: { date } });
  if (!r.hasData) return <EmptyState date={date} reason={r.reason} />;
  return <ScoreCard score={r.score!} confidence={r.confidence} factors={r.factors} flags={r.fairnessFlags} />;
  ```

- **`NaN` in Burnout risk / Consistency.** The backend now always returns a finite `consistencyScore` (clamped 0..100) and `burnoutRisk: 'low' | 'medium' | 'high'`. Belt-and-braces on the client: `Number.isFinite(x) ? x : null` before rendering, and show `—` when `null`.

- **"Advanced analytics may be unavailable" banner.** Only show it on a real network/5xx error. When `hasData: false`, render an empty-but-styled state (not red).

---

## 4. Implementation patterns (TypeScript / React-Query examples)

> The patterns below are framework-agnostic — adapt to Vue/Angular/Svelte as needed.

### 4.1 Type contracts (mirror backend exactly)

```typescript
export interface TaskRangeStats {
  startDate: string;
  endDate: string;
  timezone: string;
  scope: 'assigned_to';
  userId: string;
  tasksStarted: number;
  tasksCompleted: number;
  tasksOverdue: number;
  estimatedHours: number;
  actualHours: number;
  efficiency: number | null;
  dataQuality: { pctMissingEstimates: number; pctMissingTimeLogs: number };
  dataConfidence: 0 | 0.5 | 1;
  confidenceReasons: string[];
  compareToPrevious?: {
    previousStartDate: string;
    previousEndDate: string;
    tasksCompletedDeltaPct: number;
    actualHoursDeltaPct: number;
  };
}

export interface ReportsMeResponse {
  productivityReports: ProductivityReportRow[];
  appUsageSummaries: AppUsageRow[];
  taskSummary: TaskRangeStats | null;
  taskSummaryError: 'unavailable' | null;
}

export interface DrilldownPayload {
  userId: string;
  date: string;
  timezone: string;
  productivityReport: ProductivityReportRow;
  topApps: AppUsageRow[];
  taskSummary: TaskRangeStats;
  explainability: {
    attendanceCompliancePct: number;
    attendanceExempt: boolean;
    productivityScoreValue: number | null;
    productivityScoreLabel: string;
    components: { activeRatio: number; focusRatio: number; taskDelivery: number; idlePenalty: number };
    fairnessFlags: string[];
    confidenceReasons: string[];
  };
}

export interface ExportBundle {
  range: { startDate: string; endDate: string; timezone: string };
  rows: Array<{
    userId: string;
    userName: string;
    reportDate: string;
    attendanceStatus: 'present' | 'late' | 'absent' | 'leave' | 'holiday' | 'off_day';
    isLate: boolean;
    attendanceCompliancePct: number;
    attendanceExempt: boolean;
    productivityScoreValue: number | null;
    productivityScoreLabel: string;
    activeSecs: number;
    idleSecs: number;
    tasksCompleted: number;
    scoreConfidence: 'high' | 'med' | 'low' | 'n/a';
  }>;
  attendanceSummary: {
    present: number; late: number; absent: number;
    leave: number; holiday: number; offDay: number;
    complianceAvgPct: number;
  };
  productivitySummary: {
    avgScore: number; p10: number; p50: number; p90: number;
    lowConfidenceRatePct: number; excludedExemptDays: number;
  };
}
```

### 4.2 React-Query hooks

```typescript
export function useTaskStats(p: { startDate: string; endDate: string; timezone: string; userId?: string; compareToPrevious?: boolean }) {
  return useQuery({
    queryKey: ['tasks-stats', p],
    queryFn: () => api.get<TaskRangeStats>('/tasks/stats', { params: p }),
    staleTime: 60_000,
    retry: (n, err) => err.status >= 500 && n < 2,
  });
}

export function useMyReport(p: { period?: string; startDate?: string; endDate?: string; timezone: string }) {
  return useQuery({
    queryKey: ['reports-me', p],
    queryFn: () => api.get<ReportsMeResponse>('/reports/me', { params: p }),
    staleTime: 60_000,
  });
}

export function useDrilldown(userId: string | null, date: string | null, timezone: string) {
  return useQuery({
    enabled: !!userId && !!date,
    queryKey: ['drilldown', userId, date, timezone],
    queryFn: () => api.get<DrilldownPayload>('/reports/drilldown', { params: { userId, date, timezone } }),
  });
}

export function useExportBundle(p: ExportFilters) {
  return useQuery({
    queryKey: ['export-data', p],
    queryFn: () => api.get<ExportBundle>('/reports/export-data', { params: p }),
  });
}
```

### 4.3 Export polling helper

```typescript
export async function queueAndDownloadExport(format: 'pdf' | 'csv', filters: ExportFilters): Promise<string> {
  const { exportId } = await api.post('/reports/export', { format }, { params: filters });

  let delay = 2000;
  for (let i = 0; i < 30; i++) {
    const { status } = await api.get(`/reports/export/${exportId}`);
    if (status === 'ready') {
      const { signedUrl } = await api.get(`/reports/export/${exportId}/download`);
      return signedUrl;
    }
    if (status === 'failed') throw new Error('Export failed');
    await sleep(delay);
    if (i > 10) delay = 10_000;
  }
  throw new Error('Export timed out — try again');
}
```

### 4.4 Formatters (single source of truth)

```typescript
export const fmt = {
  pct: (v: number | null, dp = 0) => v == null ? '—' : `${v.toFixed(dp)}%`,
  score: (label: string | null) => !label ? '—' : label,           // expects backend label (handles 'N/A')
  hours: (secs?: number | null) => {
    if (!secs) return '0:00';
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    return `${h}:${m.toString().padStart(2, '0')}`;
  },
  delta: (v?: number | null) => {
    if (v == null || v === 0) return '—';
    return `${v > 0 ? '▲' : '▼'} ${Math.abs(v).toFixed(0)}%`;
  },
};
```

### 4.5 Standard error envelope handling

```typescript
api.interceptors.response.use(undefined, (err) => {
  const env = err.response?.data;
  if (env?.error) {
    err.message = env.error.message;
    err.status = env.error.statusCode;
    err.requestId = env.request_id;
  }
  return Promise.reject(err);
});
```

---

## 5. Page-by-page checklist (give to QA)

### Reports & Export (admin)
- [ ] Scope toggle filters correctly (`userId` only on My report).
- [ ] Date preset and Custom both pass `timezone`.
- [ ] Empty range shows the "No data" empty state, not an error.
- [ ] Exempt rows display `"N/A"` in productivity, but a real `%` in compliance.
- [ ] Queue export → poll → download flow works for PDF and CSV.
- [ ] Files older than 24h re-queue cleanly.

### Thresholds & Alerts (admin)
- [ ] Critical/Warning validation enforced.
- [ ] Footer fairness note is visible.
- [ ] Alerts table click opens the correct drill-down.

### Team Reports (admin / manager)
- [ ] Period chips switch immediately, no full reload.
- [ ] Avg productivity excludes exempt days (never `0%` falsely).
- [ ] Comparison capped at 5; warns over.
- [ ] Bar click opens drill-down.

### Drill-down drawer
- [ ] Banner appears on exempt days; productivity card greyed.
- [ ] Score components stacked bar sums correctly.
- [ ] Fairness flags rendered as chips with tooltips.

### My Reports (employee)
- [ ] Timezone in the helper text matches the user profile.
- [ ] `taskSummaryError: 'unavailable'` shows banner + `—` for tasks/efficiency cards (no crash).
- [ ] Charts render skeletons → data; empty states never blank.
- [ ] Task performance table tooltip explains `0%` efficiency on missing estimates.
- [ ] Export buttons reuse the queue+poll flow.

### My Productivity (employee)
- [ ] No more `NOT_FOUND` — replace dead routes with `/reports/explain-score` and friends.
- [ ] No more `NaN` — coerce numbers, divide-by-zero guards.
- [ ] "Advanced analytics" cards either show data or polite "Coming soon".

---

## 6. Performance & ops notes

- **Stagger requests** on Team Reports: don't send 5+ comparison requests in parallel; chunk to 2.
- **Cancel** in-flight requests on filter change (use `AbortController` / React-Query auto-cancel).
- **Telemetry**: include `request_id` from the response envelope in any user-reported bug toast — it makes backend trace lookups instant.
- **Bundle size**: chart libs (Recharts/Chart.js) — lazy-load report pages.
- **Copy**: keep all empty/error/exempt strings in i18n files (Arabic + English); the design is RTL-aware.

---

## 7. Reference

- Backend Swagger: **`{GATEWAY}/api/docs`** (Authorize once → Try it out on every endpoint above).
- Postman collections: `rwptms/postman/Report-APIs.postman_collection.json`, `rwptms/postman/Task-APIs.postman_collection.json` (each new endpoint ships with sample 200 / 4xx responses).
- Backend cron schedule (so the FE knows when fresh rows appear):
  - `00:00` daily — CFD snapshots
  - `01:00` daily — overdue task events
  - `03:00` daily — expired exports cleanup
  - **`23:50` daily — generates yesterday's productivity rows** (this is the data behind the screens)
- Logic doc: `rwptms/docs/api/08-reports.md` (KPI calculation / fairness rules / confidence scoring).
