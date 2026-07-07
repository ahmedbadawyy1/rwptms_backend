# report-svc — Customer SaaS Portal

**Gateway:** `/v1/reports`, `/v1/views`, `/v1/dashboards`, `/v1/insights`  
**Entitlements:** `reports.productivity`, `reports.exports`

---

## 1. Roles

| Report area | employee | manager | org_admin |
|-------------|:--------:|:-------:|:---------:|
| My reports | ✓ | ✓ | ✓ |
| Team reports | — | ✓ | ✓ |
| Org reports | — | — | ✓ |
| Export CSV/PDF | — | ✓ | ✓ |
| KPI thresholds | — | — | ✓ |
| Saved views | ✓ | ✓ | ✓ |
| Dashboard widgets | ✓ | ✓ | ✓ |

---

## 2. Pages

| Route | APIs |
|-------|------|
| `/employee/reports` | `/reports/me/*` |
| `/admin/reports/team` | `/reports/team/*` |
| `/admin/reports/org` | `/reports/org/*` |
| `/admin/dashboard` | `/dashboards/widgets`, insights |
| `/admin/reports/standup` | `/insights/standup-summary` |
| `/admin/reports/thresholds` | KPI thresholds |

---

## 3. Key APIs

| Method | Path |
|--------|------|
| GET | `/reports/me/productivity`, `/me/time`, etc. |
| GET | `/reports/team/productivity`, attendance, ... |
| GET | `/reports/org/summary` |
| POST | `/reports/*/export` |
| GET/POST/PATCH/DELETE | `/views` |
| GET/PUT | `/dashboards/widgets` |
| GET | `/insights/execution-score` |
| GET | `/insights/standup-summary?teamId=` |

---

## 4. Dashboard widgets

`PUT /dashboards/widgets` body example:

```json
{
  "widgets": [
    { "id": "w1", "type": "tasks_open", "x": 0, "y": 0, "w": 4, "h": 2 },
    { "id": "w2", "type": "team_productivity", "x": 4, "y": 0, "w": 8, "h": 4 }
  ]
}
```

Build drag-resize grid (react-grid-layout). Widget types map to report API endpoints.

---

## 5. Saved views

Save current task filters:

```http
POST /views
{
  "name": "My open bugs",
  "entityType": "tasks",
  "filters": { "status": ["open"], "priority": ["high"] },
  "isShared": false
}
```

Show in sidebar on Kanban/list pages.

---

## 6. Export flow

1. User selects date range
2. `POST /reports/team/productivity/export`
3. Download URL or async job polling

---

## 7. Checklist

- [ ] My reports page (employee)
- [ ] Team reports with date picker (manager+)
- [ ] Org reports (org_admin)
- [ ] Export buttons with entitlement gate
- [ ] Custom dashboard grid
- [ ] Saved views picker
- [ ] Execution score + standup summary cards

**Deep dive:** [api/08-reports.md](../../../api/08-reports.md) · [FRONTEND_REPORTS_API_HANDLING_GUIDE.md](../../../FRONTEND_REPORTS_API_HANDLING_GUIDE.md)
