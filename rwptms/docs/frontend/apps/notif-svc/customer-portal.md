# notif-svc — Customer SaaS Portal

**Gateway:** `/v1/notifications`

---

## 1. Roles

| Feature | employee | manager | org_admin |
|---------|:--------:|:-------:|:---------:|
| In-app feed | ✓ | ✓ | ✓ |
| Preferences | ✓ | ✓ | ✓ |
| Webhooks CRUD | — | — | ✓ |

Entitlement webhooks: `integrations.webhooks`

---

## 2. Pages & components

| UI | APIs |
|----|------|
| Bell icon + badge | `GET /notifications/unread-count` |
| Dropdown panel | `GET /notifications?limit=20` |
| `/notifications` full page | paginated list |
| `/employee/settings/notifications` | `GET/PATCH /preferences` |
| `/admin/settings/webhooks` | webhooks CRUD |

---

## 3. API

| Method | Path |
|--------|------|
| GET | `/notifications?page&limit` |
| GET | `/notifications/unread-count` |
| PATCH | `/notifications/:id/read` |
| POST | `/notifications/read-all` |
| GET/PATCH | `/notifications/preferences` |
| GET/POST/PATCH/DELETE | `/notifications/webhooks` |

---

## 4. Realtime

Subscribe `notification.created` on ws-gateway — update badge without polling.

---

## 5. Webhook admin UI

| Column | Notes |
|--------|-------|
| URL | HTTPS required |
| Events | Multi-select (task.created, etc.) |
| Secret | Show once on create |
| Status | Active / failing (last delivery) |

---

## 6. Checklist

- [ ] Notification bell + dropdown
- [ ] Full notifications page
- [ ] Preference toggles (email, in-app)
- [ ] Webhook CRUD (org_admin)
- [ ] WS integration

**Deep dive:** [api/09-notifications.md](../../../api/09-notifications.md) · [api/39-webhooks-integration-guide.md](../../../api/39-webhooks-integration-guide.md)
