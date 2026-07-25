# billing-svc — API Reference

Gateway paths: **`/v1/billing`** (customer), **`/v1/platform/*`** plan builder (operator)
Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep doc: [docs/api/32-billing-frontend-integration.md](../../api/32-billing-frontend-integration.md) · [quotas](../../api/38-usage-quotas-support-billing.md)

---

## Customer — `/v1/billing`

Role: **`org_admin`** for protected routes.

### GET `/billing/plans`  · public
| **Response `data`** | `{ plans: Plan[] }` |

```typescript
Plan: {
  id, slug, name, tagline?, maxUsers?, trialDays?, minSeats?, isPublic,
  pricing: Array<{ interval: 'monthly'|'annual', pricePerSeat, currency }>,
  features: Array<{ key, name, enabled, limitValue?: number|null }>,
  offers?: Array<{ id, name, offerType, discountPercent?, couponCode?, validUntil? }>
}
```

### POST `/billing/offers/validate`  · public
| **Body** | `{ couponCode, planSlug? }` |
| **Response `data`** | `{ valid: boolean, offer: OfferPreview|null, message? }` (invalid ≠ error) |

### GET `/billing/subscription`  · org_admin
| **Response `data`** | |
```typescript
{ planSlug, planName?, status, seatsPurchased, seatsUsed?,
  billingInterval?, currentPeriodStart?, currentPeriodEnd?, trialEndsAt?, pendingPlanSlug?,
  features: Array<{ key, enabled, limitValue?: number|null }>, stripeCustomerId? }

> While `status === 'trialing'`, show countdown from `trialEndsAt`. If Stripe period is not set yet, `currentPeriodEnd` equals `trialEndsAt`.
```

### GET `/billing/usage`  · org_admin
| **Response `data`** | `{ seats: { used, limit }, projects?, storageBytes?, meters?, plan?, periodStart, periodEnd }` |

### GET `/billing/invoices`  · org_admin
| **Response `data`** | `{ items: Invoice[] }` — `{ id, number?, status, amountDue, currency, hostedInvoiceUrl?, invoicePdf?, createdAt }` |

### POST `/billing/checkout`  · org_admin
| **Body** | `{ planSlug, seats, interval: 'monthly'|'annual', couponCode? }` |
| **Response `data`** | `{ url, sessionId? }` — redirect; **do not retry** |

### POST `/billing/portal`  · org_admin
| **Body** | `{ returnUrl? }` |
| **Response `data`** | `{ url }` — Stripe customer portal |

### POST `/billing/downgrade`  · org_admin
| **Body** | `{ planSlug }` |
| **Response `data`** | Updated subscription |

### Error codes
`FEATURE_NOT_ENTITLED` (upgrade modal) · `QUOTA_EXCEEDED` · `BILLING_NOT_CONFIGURED` · `INVALID_COUPON`.

---

## Operator plan builder — `/v1/platform/*`

Full request/response for these operator routes is in
**[platform-admin-api.md](./platform-admin-api.md)** (Plan builder, Coupons, Analytics, Feature overrides sections):

| Method | Path |
|--------|------|
| GET/POST | `/platform/features` |
| GET/POST | `/platform/plans` · PATCH `/platform/plans/:planId` |
| PUT | `/platform/plans/:planId/features` · `/pricing` |
| POST | `/platform/plans/:planId/publish` · `/offers` |
| PATCH | `/platform/offers/:offerId` |
| GET | `/platform/subscriptions` · `/platform/analytics` |
| GET | `/platform/plans/:planId/subscribers` — orgs on plan |
| GET/POST/PATCH | `/platform/coupons` · GET `/platform/coupons/:id` · GET `/platform/coupons/:id/orgs` |
| POST/GET/DELETE | `/platform/tenants/:orgId/feature-overrides` |

> **Legacy:** `/v1/super-admin/*` plan-builder routes exist for backward-compat; prefer `/v1/platform/*`.

---

## Frontend

- Customer: [../apps/billing-svc/customer-portal.md](../apps/billing-svc/customer-portal.md)
- Operator: [../apps/billing-svc/platform-admin-portal.md](../apps/billing-svc/platform-admin-portal.md)
