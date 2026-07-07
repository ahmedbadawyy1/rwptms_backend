# billing-svc — Customer SaaS Portal

**Gateway:** `/v1/billing`  
**Role:** `org_admin` for paid actions; public for pricing

---

## 1. Pages

| Route | Auth | APIs |
|-------|------|------|
| `/pricing` | Public | `GET /billing/plans` |
| `/signup` | Public | register + checkout |
| `/admin/settings/billing` | org_admin | subscription, usage, invoices |
| `/billing/success` | org_admin | Stripe return → refresh JWT |
| `/billing/cancel` | org_admin | Stripe cancel URL |

---

## 2. API reference

| Method | Path | Auth | Purpose |
|--------|------|------|---------|
| GET | `/billing/plans` | Public | Plan cards |
| POST | `/billing/offers/validate` | Public | Coupon validation |
| GET | `/billing/subscription` | org_admin | Current plan, renewal |
| GET | `/billing/usage` | org_admin | Seat usage |
| GET | `/billing/invoices` | org_admin | Invoice history |
| POST | `/billing/checkout` | org_admin | Stripe Checkout session |
| POST | `/billing/portal` | org_admin | Stripe Customer Portal |
| POST | `/billing/downgrade` | org_admin | Schedule downgrade |

---

## 3. Checkout flow

```typescript
async function startCheckout(planSlug: string, seats: number) {
  const { data } = await api.post('/billing/checkout', {
    planSlug,
    seats,
    interval: 'monthly',
    successUrl: `${window.location.origin}/billing/success`,
    cancelUrl: `${window.location.origin}/pricing`,
    couponCode: coupon || undefined,
  });
  window.location.href = data.data.url;
}
```

On `/billing/success`:
1. `POST /auth/refresh`
2. Re-decode JWT `entitlements`
3. Redirect to `/admin/dashboard`

---

## 4. Billing settings UI

| Section | Data source |
|---------|-------------|
| Current plan | `GET /subscription` |
| Seats used / limit | `GET /usage` |
| Renewal date | subscription |
| Payment method | Stripe portal link |
| Invoices table | `GET /invoices` |
| Change plan | Checkout or portal |

---

## 5. Entitlements display

Show active features from JWT `entitlements[]` on billing page so admins understand what they pay for.

---

## 6. Manager/employee

**No billing UI** — hide all billing routes from non-org_admin. Return 403 if URL guessed.

---

## 7. Checklist

- [ ] Public pricing page
- [ ] Checkout redirect
- [ ] Success page + token refresh
- [ ] Billing settings (org_admin only)
- [ ] Stripe portal button
- [ ] Coupon field on pricing
- [ ] Upgrade CTAs when `FEATURE_NOT_ENTITLED`

**Deep dive:** [api/32-billing-frontend-integration.md](../../../api/32-billing-frontend-integration.md)
