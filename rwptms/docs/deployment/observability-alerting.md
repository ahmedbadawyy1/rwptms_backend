# Observability & Alerting Runbook

## Structured Logs

All services emit JSON log lines. In the gateway, the `GlobalExceptionFilter` emits:

```json
{ "event": "http_error", "status": 500, "code": "INTERNAL_ERROR", "request_id": "...", "org_id": "...", "method": "POST", "path": "/v1/...", "message": "..." }
{ "event": "http_client_error", "status": 400, "code": "VALIDATION_ERROR", "request_id": "...", "path": "/v1/..." }
```

The billing-svc Stripe webhook controller emits:

```json
{ "event": "stripe_webhook_success", "type": "checkout.session.completed", "eventId": "evt_xxx", "duration_ms": 142 }
{ "event": "stripe_webhook_error",   "type": "customer.subscription.updated", "eventId": "evt_yyy", "error": "DB connection refused", "duration_ms": 5001 }
{ "event": "stripe_webhook_skipped", "type": "invoice.paid", "eventId": "evt_zzz", "reason": "already_processed" }
```

### Log shipping

- **Local dev**: `docker compose logs -f gateway billing-svc`
- **Production**: Ship stdout to Loki / CloudWatch using Promtail or Fluent Bit. Docker Compose prod sets `logging.driver: json-file`. Configure the log shipper to match on `event` field.

---

## Key Metrics to Track

| Metric | Source | Alert threshold |
|--------|--------|----------------|
| `stripe_webhook_error` count | billing-svc logs | > 3 errors in 10 min → PagerDuty |
| `http_error` (status=500) rate | gateway logs | > 10/min sustained → alert |
| Entitlement 403 rate by `feature` | gateway logs | spike > 50/min → investigate plan config |
| `past_due` subscription count | `org_subscriptions` table | > 5 → email ops team |
| `billing-svc` health | `GET /health` on port 3020 | no response in 30s → alert |

---

## Alerts

### billing-svc Down

Symptom: `billing-svc` HTTP port 3020 stops responding.

Resolution:
1. `docker compose ps` — check container status
2. `docker compose logs billing-svc --tail 50` — look for DB connection or Stripe init errors
3. If DB issue: verify `BILLING_DB_URL` and that postgres-billing container is healthy
4. If NATS issue: check `NATS_URL` and restart NATS container

### Stripe Webhook Error Spike

Symptom: Multiple `stripe_webhook_error` events in billing-svc logs.

Resolution:
1. Check `billing_events` table for `event_type` ending in `.error`:
   ```sql
   SELECT event_type, payload->>'error' AS error, created_at
   FROM billing_events
   WHERE event_type LIKE '%.error'
   ORDER BY created_at DESC
   LIMIT 20;
   ```
2. Check Stripe dashboard → Webhooks → recent events for failed deliveries
3. Common causes:
   - **DB unreachable**: billing-svc loses Postgres connection → fix DB, events auto-retry via Stripe
   - **Signature mismatch**: wrong `STRIPE_WEBHOOK_SECRET` → update secret in `.env.production`
   - **Plan not found**: new plan slug not seeded → run SeedService or create via Plan Builder

### Stripe past_due Subscriptions

Symptom: Multiple orgs have `status = 'past_due'` in `org_subscriptions`.

Resolution:
1. Query:
   ```sql
   SELECT org_id, stripe_customer_id, billing_email, current_period_end
   FROM org_subscriptions
   WHERE status = 'past_due'
   ORDER BY current_period_end ASC;
   ```
2. Contact billing emails with payment failure notice
3. Stripe auto-retries payment after 3, 5, 7 days (configurable in Stripe Dashboard → Settings → Billing)
4. After `N` retries, Stripe fires `customer.subscription.deleted` → billing-svc sets `canceled`

### Entitlement Guard 403 Spike

Symptom: Many `FEATURE_NOT_AVAILABLE` or `SUBSCRIPTION_INACTIVE` errors in gateway logs.

Resolution:
1. Check if a subscription webhook was missed:
   ```sql
   SELECT * FROM billing_events WHERE event_type = 'customer.subscription.updated' ORDER BY created_at DESC LIMIT 5;
   ```
2. Check `org_subscriptions.status` for affected orgs
3. If subscription is active but 403 still occurs: invalidate in-memory cache by restarting gateway, or wait up to 5 minutes for TTL expiry
4. For permanent fix: ensure `entitlements.invalidate` NATS events flow correctly from billing-svc to gateway

---

## Production Deployment Order

When deploying a SaaS schema update:

1. Run user-svc migration (tenant columns):
   ```bash
   pnpm migration:run:user-svc
   ```

2. Run billing-svc migration (all 9 billing tables):
   ```bash
   pnpm migration:run:billing-svc
   ```

3. Restart billing-svc (runs SeedService on boot to populate default plans/features):
   ```bash
   docker compose restart billing-svc
   ```

4. Run backfill for existing orgs:
   ```bash
   pnpm backfill:billing-orgs -- --dry-run
   # Review output, then:
   pnpm backfill:billing-orgs -- --plan=free --grandfather-business
   ```

5. Restart gateway (picks up new NATS event subscriptions):
   ```bash
   docker compose restart gateway
   ```

6. Verify in Stripe Dashboard: ensure webhook endpoint is configured for `https://api.<domain>/webhooks/stripe`

7. Super-admin: override paying customers to correct plans via `PATCH /v1/super-admin/orgs/:orgId/subscription`

8. Notify users to refresh their browser / re-login to get updated JWT entitlements.
