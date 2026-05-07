# Frontend Implementation Checklist — Reports & Tasks

> Pass-through checklist for the **frontend team**. Tick each box only after manual + automated verification on staging. Companion doc: [`FRONTEND_REPORTS_AND_TASKS_GUIDE.md`](./FRONTEND_REPORTS_AND_TASKS_GUIDE.md).
>
> Legend: `[ ]` to-do · `[x]` done · `[~]` partially done (add note) · `[N/A]` not applicable for this org.
>
> **Definition of Done for this whole epic:** every page below renders the right data on staging with at least 1 employee + 1 manager account, all 4 states (loading / error / empty / fallback) are visually verified, no `NaN` / `NOT_FOUND` / blank screens remain, and QA has ticked every box in §10.

---

## 0. Foundations (must be done before any page work)

### 0.1 API client
- [ ] HTTP client wraps every call with `Authorization: Bearer <access_token>`.
- [ ] Response interceptor unwraps the envelope `{ success, data, error, request_id }`.
- [ ] Errors throw with `{ status, message, requestId }` so toasts can show `Request ID: ...`.
- [ ] Base URL is configurable via env (`VITE_API_BASE` / equivalent), no hardcoded hosts.
- [ ] All requests cancellable on unmount (AbortController / React-Query).

### 0.2 Shared types
- [ ] `TaskRangeStats` interface added (matches §4.1 of the guide).
- [ ] `ReportsMeResponse` includes `taskSummary` + `taskSummaryError`.
- [ ] `DrilldownPayload` interface added.
- [ ] `ExportBundle` interface added (with `attendanceSummary` / `productivitySummary`).
- [ ] Types are generated/validated against `{GATEWAY}/api/docs-json` OR kept in sync via PR review.

### 0.3 Shared hooks
- [ ] `useTaskStats(params)` hook implemented.
- [ ] `useMyReport(params)` hook implemented.
- [ ] `useDrilldown(userId, date, tz)` hook implemented (enabled gate present).
- [ ] `useExportBundle(filters)` hook implemented.
- [ ] `queueAndDownloadExport(format, filters)` helper implemented (poll + back-off + 30 attempts cap).

### 0.4 Shared formatters (`fmt`)
- [ ] `fmt.pct(value, dp)` — returns `—` for `null/undefined`.
- [ ] `fmt.score(label)` — passes through backend label (handles `"N/A"`).
- [ ] `fmt.hours(secs)` — `H:MM` format, returns `0:00` for nullish.
- [ ] `fmt.delta(value)` — signed arrow `▲ / ▼`, `—` when 0/null.
- [ ] All KPI cards/tables use `fmt.*` (no inline `.toFixed` calls).

### 0.5 Cross-cutting rules
- [ ] `timezone` query param is sent on **every** reports/tasks call (defaults to user profile TZ).
- [ ] No client-side period math — `today` / `this_week` / `this_month` always sent as `period=`.
- [ ] React-Query (or equivalent) configured: `staleTime ≥ 60s`, retry only on 5xx (max 2).
- [ ] RBAC gating: pages/cards hidden client-side based on JWT `role` (don't rely solely on backend 403).
- [ ] Number cells **never** show `NaN`, `Infinity`, or `undefined`.
- [ ] Color is never the only signal (status chips have icon + text).
- [ ] RTL verified (Arabic locale): tables, charts, and date pickers all mirror correctly.
- [ ] Every chart has `role="img"` + a textual `aria-label` summary.

---

## 1. Admin — Reports & Export (`/admin/reports-export`)

### 1.1 Layout
- [ ] Header (title + breadcrumbs).
- [ ] Filter row: Scope toggle · Team dropdown · Date range · Timezone (with helper text "Times shown in *<TZ>*").
- [ ] Top-right export buttons (PDF + CSV).
- [ ] KPI strip (4 cards).
- [ ] Tabbed table: **Attendance compliance** | **Productivity score**.
- [ ] Queue export card at the bottom.

### 1.2 KPI strip
- [ ] Compliance avg → `attendanceSummary.complianceAvgPct` (`%` integer).
- [ ] Avg productivity (excl. exempt) → `productivitySummary.avgScore` (1 dp).
- [ ] Low-confidence days → `productivitySummary.lowConfidenceRatePct` (`%`).
- [ ] Exempt days excluded → `productivitySummary.excludedExemptDays` (with tooltip).

### 1.3 Attendance compliance tab
- [ ] Columns: User · Date · Status (chip) · Late? · Compliance %.
- [ ] Status chip colors: present=green, late=amber, absent=red, leave=blue, holiday=purple, off_day=grey.
- [ ] Compliance % shows even when `attendanceExempt: true`.

### 1.4 Productivity score tab
- [ ] Columns: User · Date · Productivity (label) · Active hrs · Idle hrs · Tasks completed · Confidence chip.
- [ ] Renders `productivityScoreLabel` (`"N/A"` on exempt days, never `0%`).
- [ ] Confidence chip from `scoreConfidence` (`high` / `med` / `low` / `n/a`).
- [ ] Row click opens **Drill-down drawer** (§4).

### 1.5 Filters wiring
- [ ] Scope toggle: "My report" sends `userId=<JWT sub>`; "All users" omits `userId`.
- [ ] Team dropdown sends `teamId=<uuid>` (manager+ only).
- [ ] Period chips set `period=`; Custom unlocks `startDate` + `endDate`.
- [ ] Timezone defaults to user profile, override visible.

### 1.6 Empty / error / fallback
- [ ] Empty range shows the documented copy ("No data for this period…") with widen-range CTA.
- [ ] Dev/staging only: "Generate yesterday now" CTA hits `POST /v1/reports/me/generate-daily`.
- [ ] 5xx → inline error + Retry, never blank.
- [ ] No `0%` shown for empty productivity ranges (use `—` or `"N/A"`).

### 1.7 Queue export flow
- [ ] Queue button disabled while in flight.
- [ ] `POST /v1/reports/export?<filters>` body `{ format }` sends correct query.
- [ ] Polling loop: every 2s for 90s, then 10s, max ~5 min.
- [ ] On `ready`, two paths supported:
  - [ ] **Preview** → `GET /v1/reports/export/:id/download?disposition=inline` → open `downloadUrl` in new tab OR embed via `<iframe src>`. Browser renders the PDF in its built-in viewer.
  - [ ] **Download** → `GET /v1/reports/export/:id/download?disposition=attachment` (default) → trigger save via temporary `<a download href>`.
- [ ] `failed` → toast + Retry button.
- [ ] Stale `exportId` (older than 24h) returns 404/400 → re-queue automatically with confirmation.

### 1.8 PDF preview UX
- [ ] Two buttons in the export panel: **Preview** (eye icon) + **Download** (download icon). Not just one.
- [ ] Preview opens in new tab OR in an in-page modal (`<iframe>` with `width:100%; height:80vh`).
- [ ] Filename shown in the modal title bar matches `data.filename` from the API.
- [ ] No popup blocker issues: download triggers via `<a download>` element; preview uses `window.open(url, '_blank', 'noopener')` immediately after the user click.
- [ ] Re-clicking Preview within 24h does NOT re-queue — just calls `/download?disposition=inline` again with the same `exportId`.

---

## 2. Admin — Thresholds & Alerts (`/admin/threshold-alerts`)

### 2.1 Stat cards
- [ ] Active Thresholds count from `/v1/reports/thresholds?limit=100`.
- [ ] Active Targets card hidden if endpoint unused (no broken card).
- [ ] Total Alerts from `/v1/reports/alerts?limit=1` `meta.total`.
- [ ] Critical Alerts from `/v1/reports/alerts?severity=critical&limit=1`.

### 2.2 Thresholds tab
- [ ] Table: Metric · Warning · Critical · Alert manager · Status · actions.
- [ ] Create modal with cross-field validation:
  - [ ] "lower is better" metrics (idle %, overdue): critical ≤ warning.
  - [ ] "higher is better" metrics (productivity %): critical ≥ warning.
- [ ] Update via `PATCH /v1/reports/thresholds/:id`.
- [ ] Delete with confirmation dialog.

### 2.3 Alerts tab
- [ ] Pagination + filters (severity, metric, date).
- [ ] Row click opens drill-down drawer for the user+date.

### 2.4 Fairness contract
- [ ] Footer note: "Productivity-based alerts are not raised on holidays, leave, off-days, or low-confidence days. Attendance alerts are evaluated independently."

---

## 3. Admin — Team Reports (`/admin/reports`)

### 3.1 Filters & header
- [ ] Team dropdown.
- [ ] Period chips (Today · This Week · This Month · Custom).
- [ ] Top-right Export PDF / CSV buttons.

### 3.2 KPI strip (4 cards)
- [ ] Avg productivity → uses `productivitySummary.avgScore` (excludes exempt). Shows `—` when denominator is 0.
- [ ] Team size.
- [ ] Total active hours.
- [ ] Days with trend (delta indicator from `compareToPrevious` if available).

### 3.3 Charts
- [ ] Team overview (line/area, productivity by day).
- [ ] Team average over time.
- [ ] Productivity by employee (bar, sorted desc, top names truncated to 16 chars + tooltip).
- [ ] Employee comparison (multi-select, **max 5**, warns when exceeded).

### 3.4 Drill-down trigger
- [ ] Click on any user-date data point opens the drill-down drawer (§4).

### 3.5 No-data UX
- [ ] Charts render skeleton on load (no blank wall).
- [ ] Empty state copy matches existing screen.

---

## 4. Drill-down drawer (reusable from §1 & §3)

- [ ] Endpoint wired: `GET /v1/reports/drilldown?userId=&date=&timezone=`.
- [ ] Header: avatar + name + date + timezone.
- [ ] **Two big cards**: Attendance compliance (always shown) + Productivity score (greyed when exempt).
- [ ] Score components stacked bar (active, focus, taskDelivery, idlePenalty); values 0..1 sum visually correct.
- [ ] Top apps bar chart (top 5, color by `appCategory`).
- [ ] Day task summary card (5 numbers + small `dataQuality` block).
- [ ] Fairness flags rendered as chips with tooltips.
- [ ] `confidenceReasons[]` listed in plain language.
- [ ] **Exempt-day banner** appears when `productivityScoreValue === null`.
- [ ] Footer "Open full report for this day" link works.
- [ ] Drawer is keyboard-dismissable (Esc) and focus-trapped.

---

## 5. Employee — My Reports (`/employee/reports`)

### 5.1 Single-call fetch
- [ ] Page mount fires 3 parallel calls: `/reports/me`, `/reports/tasks/performance`, optional `/reports/timeline/<self>`.
- [ ] All 3 share the same `period`/`timezone` params.

### 5.2 KPI cards
- [ ] Productivity score → avg of `productivityReports[].policyAdjustedProductivityScore`. Shows `—` when all rows exempt or empty.
- [ ] Active hours → `H:MM` format.
- [ ] Tasks completed → `taskSummary.tasksCompleted`. Falls back to `—` on `taskSummaryError`.
- [ ] **Efficiency** → `taskSummary.efficiency` formatted as `%`. Was `--` in screenshot — must populate now.

### 5.3 Charts
- [ ] Active vs Idle Time (stacked/grouped bar).
- [ ] Productivity History (line, gaps for exempt days, NOT zeros).
- [ ] App category breakdown (donut by `appCategory`).
- [ ] Top apps (horizontal bar, top 6 by `totalSecs`).
- [ ] Hourly heatmap from timeline endpoint OR placeholder text "Timeline not configured" (no error).

### 5.4 Task performance table
- [ ] Columns: Task title · Project · Status · Estimated · Actual · Efficiency.
- [ ] `--` shown when estimated/actual are null.
- [ ] Tooltip on `0%` efficiency: "No estimate set; efficiency cannot be computed".

### 5.5 Period chips
- [ ] Today · This Week · This Month · Custom set `period=` (server-derived).
- [ ] Daily / Weekly / Monthly are client-side bucket sizes only.
- [ ] Helper text shows the **actual user timezone** (not hardcoded UTC).

### 5.6 Fallback / error handling
- [ ] `taskSummaryError === 'unavailable'` → small banner "Task summary temporarily unavailable…" + `—` for tasks/efficiency cards (rest of the page still works).
- [ ] 401 → redirect to login.
- [ ] 5xx → retry button, no blank screen.

### 5.7 Export
- [ ] Both PDF and CSV buttons reuse the same queue→poll→download helper.
- [ ] User-scoped automatically (no manual `userId` param needed for `/me`-style export).
- [ ] PDF "Preview" button works: opens in browser viewer via `?disposition=inline`.
- [ ] PDF "Download" button forces save via `?disposition=attachment` + `<a download>`.
- [ ] CSV always downloads (preview is meaningless for CSV).

---

## 6. Employee — My Productivity (`/employee/productivity`)

### 6.1 Bug fixes (top priority — both visible in screenshot)
- [ ] No more `NOT_FOUND` red banner anywhere on the page (backend now returns 200 with `hasData: false`).
- [ ] No more `NaN` value in any card (Burnout risk, Consistency, etc.).

### 6.2 Wiring (final contract)
- [ ] Explain score card → `GET /v1/reports/explain-score?date=<YYYY-MM-DD>`:
  - [ ] If `data.hasData === false` → render empty state with `reason` (e.g. "no_report_for_date" → "No productivity data for this day yet").
  - [ ] If `hasData === true` → render `data.score` (numeric + donut) and `data.confidence` chip.
- [ ] Score factors list/donut → `data.factors[]` flat array (each `{ key, label, valuePct, isPenalty? }`).
- [ ] Fairness flags chips → `data.fairnessFlags[]` (top-level — no longer nested under `explanation`).
- [ ] Advanced analytics → `GET /v1/reports/analytics/advanced?period=&startDate=&endDate=&timezone=`:
  - [ ] If `data.hasData === false` → empty state (no red error).
  - [ ] Otherwise: `trends[]` (line chart), `consistencyScore` (0..100 card), `burnoutRisk` (`low/medium/high` chip), `bestWorkingHours[]`.

### 6.3 Defensive number handling
- [ ] All numeric fields coerced via `Number.isFinite(x) ? x : null` before rendering.
- [ ] Always show `—` (em dash) when value is `null`, never `0`, `NaN`, `undefined`, or empty string.
- [ ] No division on the client; the backend pre-computes percentages.

### 6.4 Date range
- [ ] Start/End default to today.
- [ ] Sends `timezone=` from profile (not hardcoded UTC).
- [ ] Calling explain-score for a date with no row shows the empty state (NOT a toast).
- [ ] Calling analytics/advanced for a range with no rows shows the empty state (NOT a toast).

### 6.5 Audit (one-time client cleanup)
- [ ] Remove any old try/catch on `/explain-score` that mapped a thrown error → red `NOT_FOUND` banner. The endpoint never throws on missing data anymore.
- [ ] Remove any client-side burnout/consistency math; consume backend fields directly.
- [ ] Remove dead routes if any (`grep` your client for `analytics/advanced` and `explain-score` to make sure paths match exactly).

---

## 7. Live Dashboard / Manager Dashboard (`/admin/live-dashboard`)

> Not new in this epic but it shares the data model — verify it doesn't regress.

- [ ] `GET /v1/reports/manager-dashboard` still working.
- [ ] Heartbeat / currentApp updates at the documented poll interval.
- [ ] Click on a teammate row opens the drill-down for **today**.

---

## 8. Cross-page UX checks (do once across the app)

- [ ] Skeletons render in <100ms for every list/card.
- [ ] No flash of `0%` / `NaN` / "undefined" anywhere.
- [ ] Toasts include `Request ID` so users can copy it for support.
- [ ] All "Try again" buttons actually retry the failed request (not a full page reload).
- [ ] All status chips use the same component (single source of truth).
- [ ] All date pickers use the same component & locale.
- [ ] Lazy-load chart libraries; report pages don't pull them on the dashboard route.
- [ ] Console is clean (no warnings on report pages).

---

## 9. i18n (Arabic + English)

- [ ] Every empty-state, error, banner, and exempt-day string is in i18n files.
- [ ] Numbers/dates use the locale formatter (`Intl.NumberFormat` / `Intl.DateTimeFormat`).
- [ ] RTL: tables, charts, drawers, drill-down stacked bars all mirror correctly.
- [ ] Long Arabic labels don't break layouts (truncate + tooltip).

---

## 10. QA sign-off matrix

> Run each scenario as both an **employee** and a **manager** account. Tick when reproduced + verified.

| # | Scenario | Employee | Manager / Org admin |
|---|---|---|---|
| 1 | Page loads with timezone helper text matching profile TZ | [ ] | [ ] |
| 2 | All 4 states (loading/error/empty/fallback) visible somewhere | [ ] | [ ] |
| 3 | Stop `task-svc` → `/reports/me` still works, banner appears | [ ] | [ ] |
| 4 | Exempt day visible (leave/holiday) → productivity shows "N/A", compliance shows % | [ ] | [ ] |
| 5 | Date range with no data → empty state, not error | [ ] | [ ] |
| 6 | Queue PDF export → poll → **Preview** opens in browser viewer | [ ] | [ ] |
| 6b | Queue PDF export → poll → **Download** saves the file with the right filename | [ ] | [ ] |
| 7 | Queue CSV export → poll → download saves the file | [ ] | [ ] |
| 7b | Re-clicking Preview within 24h reuses `exportId` (no re-queue) | [ ] | [ ] |
| 8 | Drill-down drawer opens on row/bar click | N/A | [ ] |
| 9 | Drill-down on exempt day shows greyed productivity card + banner | N/A | [ ] |
| 10 | Threshold create with invalid critical/warning combo blocks save | N/A | [ ] (org admin) |
| 11 | Alerts list paginates and opens drill-down | N/A | [ ] |
| 12 | Comparison capped at 5 employees | N/A | [ ] |
| 13 | Switching period chips cancels in-flight requests | [ ] | [ ] |
| 14 | Concurrent rapid filter changes → final state matches last filter | [ ] | [ ] |
| 15 | RTL (Arabic) layout looks identical in mirror | [ ] | [ ] |
| 16 | Console has zero warnings on report pages | [ ] | [ ] |
| 17 | Lighthouse a11y ≥ 95 on My Reports | [ ] | [ ] |
| 18 | Network tab: every reports/tasks request includes `timezone=` | [ ] | [ ] |
| 19 | Network tab: no retried 4xx responses | [ ] | [ ] |
| 20 | Logout works from any report page | [ ] | [ ] |

---

## 11. Production readiness

- [ ] All env vars documented in README/`.env.example`.
- [ ] Source maps disabled in production OR uploaded to error tracker.
- [ ] Sentry/Datadog tag every error with `request_id` from the response envelope.
- [ ] Page-level performance budget: TTI ≤ 2.5s on 3G fast (Lighthouse).
- [ ] Telemetry event for "Export queued / ready / failed" (so we can watch funnels).
- [ ] Telemetry event for "Drill-down opened" (with `userId`, `date` hashed).
- [ ] Manual smoke test on **Safari iOS** and **Chrome Android** (PDF download path).
- [ ] CI: `pnpm typecheck` and `pnpm test` green; type definitions match Swagger schema.

---

## 12. Sign-off

- [ ] **FE Lead** has reviewed and ticked §0–§6 (foundations + each page).
- [ ] **QA** has run §10 matrix end-to-end on staging with at least 1 employee, 1 manager, 1 org admin account.
- [ ] **Product** has accepted the empty/exempt/fallback copy and IA on each page.
- [ ] **Backend** has confirmed the FE matches the Swagger contract at `{GATEWAY}/api/docs`.
- [ ] **Design** has signed off on RTL + a11y.
- [ ] Release notes drafted (mention the 4 new endpoints + the fairness rules so support is ready).

---

> Once **every** box above is ticked (or explicitly marked `N/A` with reason), this epic is ready for production.
