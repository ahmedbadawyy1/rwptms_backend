# report-svc — API Reference

Gateway paths: **`/v1/reports`**, **`/v1/insights`**, **`/v1/dashboard`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/08-reports.md](../../api/08-reports.md) · [my reports](../../api/20-my-reports-portal.md)

Role legend: **E** any user · **M** manager+ · **A** org_admin

---

## Personal reports

### GET `/reports/me`  · **E**
| **Query** | `date?`, `startDate?`, `endDate?` |
| **Response `data`** | Productivity report (score, active hours, apps, tasks) |

### GET `/reports/compliance/me`  · **E** — attendance/compliance summary
### GET `/reports/explain-score`  · **E**
| **Query** | `date?` | **Response `data`** | Score breakdown `{ components[], total }` |
### GET `/reports/tasks/performance`  · **E/M** — per-task performance
### GET `/reports/execution-score`  · **E** — unified execution score
### GET `/reports/analytics/advanced`  · **E** — advanced personal analytics

### POST `/reports/me/generate-daily`
| **Body** | `{ date? }` |
| **Response `data`** | `{ generated: true, rows }` |

---

## Manager / team · **M**

| Method | Path | Query | Response `data` |
|--------|------|-------|-----------------|
| GET | `/reports/drilldown` | `userId`, `date` | Single user+day detail |
| GET | `/reports/user/:userId` | `date?`, range | User report |
| GET | `/reports/team/:teamId` | range | Team report |
| GET | `/reports/compliance/team/:teamId` | range | Team compliance |
| GET | `/reports/team-benchmark` | `teamId?` | Benchmark + percentile |
| GET | `/reports/productivity/team/all` | range | All teams productivity |
| GET | `/reports/apps/:userId` | range | App usage for user |
| GET | `/reports/timeline/:userId` | `date` | Full-day timeline |
| GET | `/reports/comparison` | `userIds[]`, range | Compare employees |
| GET | `/reports/manager-dashboard` | — | Manager overview |
| GET | `/reports/alerts` | — | Alert list |

---

## Org · **A**

| Method | Path | Response `data` |
|--------|------|-----------------|
| GET | `/reports/org` | Org report |
| GET | `/reports/compliance/org` | Org compliance |
| GET | `/reports/productivity/org` | Org productivity (alias) |
| POST | `/reports/admin/trigger-org-daily-digest` | `{ sent: true }` (body `{ date }`) |

---

## Targets & thresholds

| Method | Path | Role | Body |
|--------|------|------|------|
| GET | `/reports/targets` | M | — |
| POST | `/reports/targets` | M | `{ userId?, metric, value }` |
| GET | `/reports/thresholds` | A | — |
| POST | `/reports/thresholds` | A | `{ metric, min?, max? }` |
| PATCH | `/reports/thresholds/:id` | A | partial |
| DELETE | `/reports/thresholds/:id` | A | — |

---

## Exports

### POST `/reports/export`
| **Body** | `{ type, format: 'pdf'|'csv', filters }` |
| **Response `data`** | `{ exportId, status }` |

### GET `/reports/export-data`  · inline data export
### GET `/reports/export/:exportId`
| **Response `data`** | `{ status: 'queued'|'ready'|'failed' }` |

### GET `/reports/export/:exportId/download`
| **Response `data`** | `{ url }` — signed download |

---

## Insights — `/v1/insights`

### POST `/insights/standup/generate`
| **Body** | `{ date?, teamId? }` |
| **Response `data`** | `{ summary, highlights[], blockers[] }` |

---

## Dashboard — `/v1/dashboard`

### GET `/dashboard/employee`
| **Response `data`** | Employee home widgets (tasks, time, notifications summary) |

---

## Platform (company admin)

Daily report backfill is an operator action:
`POST /v1/platform/reports/backfill-daily` — see [platform-svc.md](./platform-svc.md).

---

## Frontend

- [../apps/report-svc/customer-portal.md](../apps/report-svc/customer-portal.md)
