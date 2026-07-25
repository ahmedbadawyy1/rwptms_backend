# Usage quotas, support tickets, billing & coupons

API guide for customer portal and Taskio admin integrations.

## Usage API

`GET /v1/billing/usage` (org_admin JWT)

Returns seats, projects, storage, metered features, and plan summary:

```json
{
  "seats": { "used": 8, "limit": 100, "available": true },
  "projects": { "used": 2, "limit": 3, "available": true },
  "storage": { "usedBytes": 0, "limitGb": 5, "available": true },
  "features": {
    "collab.meetings": { "used": 12, "limit": 50, "unit": "hours", "period": "month" }
  },
  "plan": { "slug": "business", "status": "active", "trialEndsAt": null, "currentPeriodStart": "...", "currentPeriodEnd": "..." },
  "periodStart": "2026-07-01T00:00:00.000Z",
  "periodEnd": "2026-08-01T00:00:00.000Z"
}
```

## Quota error codes

| Code | HTTP | When |
|------|------|------|
| `PROJECT_LIMIT_REACHED` | 403 | `maxProjects` exceeded |
| `SEAT_LIMIT_REACHED` | 403 | Seat cap hit |
| `STORAGE_LIMIT_REACHED` | 403 | Storage cap hit |
| `FEATURE_LIMIT_REACHED` | 403 | Metered feature limit (e.g. meeting hours) |
| `SUBSCRIPTION_READ_ONLY` | 403 | `past_due` — writes blocked |
| `QUOTA_EXCEEDED` | 403 | Generic quota failure |

## JWT claims (workspace tokens)

Access tokens include:

- `aud: "workspace"`
- `orgPlan`, `subscriptionStatus`, `entitlements[]`
- `trialEndsAt` (ISO string)
- `quotas`: `{ seats, projects, storageGb }` snapshot

## Support tickets (customer)

| Method | Path | Role |
|--------|------|------|
| POST | `/v1/support/tickets` | org_admin |
| GET | `/v1/support/tickets` | all org members |
| GET | `/v1/support/tickets/:id` | all org members |
| POST | `/v1/support/tickets/:id/messages` | org_admin |

## Platform support queue

| Method | Path | Role |
|--------|------|------|
| GET | `/v1/platform/support/tickets` | platform_admin, platform_support |
| PATCH | `/v1/platform/support/tickets/:id/status` | platform |
| PATCH | `/v1/platform/support/tickets/:id/assign` | platform |

## Coupons

| Method | Path | Audience |
|--------|------|----------|
| POST | `/v1/billing/offers/validate` | Public / customer |
| GET/POST/PATCH | `/v1/platform/coupons` | platform_admin |

Checkout: pass `couponCode` in `POST /v1/billing/checkout`.

## Invoices & downgrade

- `GET /v1/billing/invoices` — Stripe invoice list with PDF URLs
- `POST /v1/billing/downgrade` — `{ planSlug }` schedules downgrade at period end

## NATS patterns (internal)

- `billing.get_usage`, `billing.check_quota`, `billing.record_usage`, `billing.reconcile_org`
- `support.create_ticket`, `support.list_tickets`, …

## Local services

```bash
docker compose up -d postgres-support   # port 5457
pnpm start:dev:support-svc
pnpm start:dev:billing-svc
```
