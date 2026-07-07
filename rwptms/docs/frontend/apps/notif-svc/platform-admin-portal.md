# notif-svc — Platform Admin Portal

## Applicability

**No notification UI** in platform admin.

In-app and email notifications are per-tenant, consumed in customer workspace.

---

## Indirect touchpoints

| Event | Platform action |
|-------|-----------------|
| Tenant provisioned | Server sends invite email (notif-svc) — no admin UI |
| Support ticket reply | Platform support queue may trigger customer email |

Platform staff do not configure tenant webhooks from admin portal.
