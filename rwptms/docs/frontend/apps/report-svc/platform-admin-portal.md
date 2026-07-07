# report-svc — Company Admin Portal (Detailed Spec)

**Epic:** E7 Operations  
**User story:** PA-E7-02  
**Phase:** 4

---

## 1. Overview

Ops tool to **backfill daily productivity reports** after incidents or migrations. Not used day-to-day.

---

## 2. Page

**Route:** `/operations/reports`  
**Role:** `platform_admin`

---

## 3. API

```http
POST /v1/platform/reports/backfill-daily
```

### Body

```typescript
interface BackfillDailyReportsRequest {
  startDate: string;   // ISO date "2026-06-01"
  endDate: string;     // ISO date "2026-06-30"
  orgId?: string;      // optional — single tenant; omit = all tenants
}
```

---

## 4. UI

```
┌─────────────────────────────────────────┐
│ Report backfill (danger zone)            │
├─────────────────────────────────────────┤
│ From date: [________]                    │
│ To date:   [________]                    │
│ Scope:     ( ) All tenants               │
│            ( ) Single tenant [select ▼]  │
│                                          │
│ [ Run backfill ]                         │
└─────────────────────────────────────────┘
```

Confirmation modal: type `BACKFILL` to confirm.

Show result message or job ID if async.

---

## 5. Analytics note

Dashboard MRR charts use `GET /analytics` (billing-svc) — not this endpoint.

---

## 6. Checklist

- [ ] Backfill form under Operations
- [ ] Date validation (end >= start)
- [ ] Optional tenant picker from `GET /tenants`
- [ ] Admin-only guard

---

## 7. Customer reports

Team/productivity reports: [customer-portal.md](./customer-portal.md)
