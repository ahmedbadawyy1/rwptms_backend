# screenshot-svc — Customer SaaS Portal

**Gateway:** `/v1/screenshots`  
**Entitlement:** `monitor.screenshots`  
**Policy:** `/v1/admin/monitoring-policy` (admin-svc)

---

## 1. Roles

| Action | employee | manager | org_admin |
|--------|:--------:|:-------:|:---------:|
| View own screenshots | limited | — | — |
| View team gallery | — | ✓ | ✓ |
| Delete screenshot | — | — | ✓ |
| Edit capture policy | — | — | ✓ |

---

## 2. Pages

| Route | Description |
|-------|-------------|
| `/admin/monitoring/screenshots` | Filterable gallery |
| `/admin/settings/monitoring` | Interval, blur, retention (with admin-svc) |
| `/employee/settings/privacy` | Policy acknowledgement |

---

## 3. API

| Method | Path | Role |
|--------|------|------|
| GET | `/screenshots?userId&from&to&page` | manager+ |
| GET | `/screenshots/:id` | manager+ |
| GET | `/screenshots/users/:userId` | manager+ or self |
| DELETE | `/screenshots/:id` | org_admin |

---

## 4. Gallery UI

Filters: user, date range, project/session  
Grid: thumbnail, timestamp, window title, user name  
Lightbox: full image, metadata, delete (org_admin)

---

## 5. Privacy

Show monitoring disclosure banner when org policy requires consent. Link to policy doc from admin-svc acknowledgements.

---

## 6. Checklist

- [ ] Screenshot gallery with filters
- [ ] Lightbox viewer
- [ ] Policy settings integration
- [ ] Entitlement gate `monitor.screenshots`

**Deep dive:** [api/07-screenshots.md](../../../api/07-screenshots.md) · [api/21-screenshot-policy-frontend.md](../../../api/21-screenshot-policy-frontend.md)
