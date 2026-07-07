# Taskio — Execution Plan (from Cursor Audit)

This turns the audit into something you can actually run: phases, sequencing, who owns what, and what "done" looks like for the items that matter most. Order follows the audit's own logic — fix what can leak data or break trust first, then unblock enterprise deals, then harden scale, then build the features that make you better than Jira/ClickUp.

---

## Phase 0 — Stop the bleeding (this week, before anything else ships)

These are active tenant-isolation bugs. Until fixed, you have a real cross-tenant data exposure risk in production. Nothing else in this plan matters if this isn't closed first.

| Fix | File(s) | What "done" looks like |
|---|---|---|
| `findOneOrThrow(id)` must require `orgId` | `task-svc: task.service.ts:336-342` | Every call site passes `organizationId`; loader throws `NotFoundException` (not `ForbiddenException`, to avoid leaking existence) if org doesn't match |
| Pin/unpin message has no membership check | `comm-svc: message.service.ts:368-371,437-439` + `controller:457-464` | Add channel membership + org check before mutation |
| Channel load doesn't verify org | `comm-svc: channel.service.ts:224` | Add `organizationId` to the query |
| Project GET allows omitted `orgId` | `project-svc: project-svc.controller.ts:571-575` | Make `orgId` required at the gateway guard level, not optional at query level |
| Workspace JWT strategy doesn't require `aud === 'workspace'` | `jwt.strategy.ts` | Explicitly reject any token where `aud !== 'workspace'`, not just where `aud === 'platform'` |

**Action:** Treat this as a hotfix branch, not part of a sprint. Write a regression test per fix: "user A cannot read/mutate org B's data via this endpoint." Ship this week.

**Also flag internally:** the NATS-internal handlers with no auth (`LIST_FOR_KANBAN`, `PROJECT_STATUS_COUNTS`, etc., and the platform subjects like `GET_ORG_BY_ID`) are "safe" only if NATS is genuinely unreachable from outside your network. Confirm that with infra this week — firewall/VPC rules, not just an assumption. If NATS is exposed at all, this is Phase 0 too.

---

## Phase 1 — Enterprise sales blockers (next 4–6 weeks)

You can't sell to a mid-size or enterprise customer without these. Sequence matters — GDPR and audit trail are usually asked for in the *first* security questionnaire, before SSO even comes up.

### 1. Customer-facing audit trail (2 weeks)
Extend `admin-svc`'s audit pipeline from path-level HTTP logging to semantic, per-action events (`task.updated`, `screenshot.viewed`, `report.exported`), with retention policy and a customer-facing export endpoint gated on the already-existing `security.audit` feature key. This is cheaper than SSO and unblocks more deals per week of work than anything else on this list.

### 2. GDPR export/delete orchestrator (3 weeks)
Build the real thing behind the current stub (`user-svc.controller.ts:1041-1063`):
- New `compliance-svc` (or orchestrator inside `platform-svc`) owns the job.
- **Export:** parallel fan-out — each service implements `*.export_org(orgId)`, writes to MinIO, zip + presigned URL + email via `notif-svc`.
- **Delete:** saga, not fan-out — suspend org → delete MinIO prefixes → per-DB hard delete in dependency order → Stripe cancel → `platform_audit_events` entry. Add a legal-hold flag on `organization` that blocks delete.
- Fix inconsistent soft/hard delete semantics across services *before* wiring the saga, or the saga will have to special-case every service.

### 3. Enterprise SSO (SAML/OIDC) + SCIM (4–5 weeks)
- `IdpConnection` entity per org (metadata URL, entity ID, ACS URL, cert rotation, `protocol: saml|oidc`).
- `EnterpriseAuthService` with `SamlAuthProvider` / `OidcAuthProvider` behind a common interface.
- JIT provisioning: map IdP groups → `UserRole` / project membership via `user-svc`.
- SCIM 2.0 endpoints for user/group sync — procurement checklists ask for this by name.
- Wire to existing `security.sso` feature key (already seeded).
- SSO sessions still issue your normal workspace JWTs via `TokenService.generateTokenPair` — don't build a parallel session system.

### 4. Per-org rate limiting (1 week)
Right now it's global IP throttling only. Add Redis sliding-window middleware keyed `rl:org:{orgId}`, tiered by plan (Free/Team/Business/Enterprise), returning `429 RATE_LIMIT_EXCEEDED`. Cheap, and enterprise security reviews ask about it directly.

**Parallel track, not blocking:** Stripe webhook idempotency fix (unique constraint on `stripe_event_id` + `ON CONFLICT`, plus emit `entitlements.invalidate` on `invoice.paid` not just `subscription.updated`). Small, but it's a real correctness bug — do it whenever a billing-svc engineer has a free day in this phase.

---

## Phase 2 — Reliability & scale hardening (parallel with Phase 1, ongoing)

Not customer-facing, but this is what breaks under your first real load spike or the first time a downstream service goes down mid-incident.

| Fix | Effort | Why now |
|---|---|---|
| NATS client timeouts + circuit breaker (`libs/shared`, wrap `nats-clients.module.ts`) | M | Currently a dead downstream service just hangs until the 30s HTTP timeout — every request queues instead of failing fast |
| Backup/DR: nightly `pg_dump` per DB → MinIO/S3, MinIO versioning, documented RPO/RTO, quarterly restore test | M | You have zero backup story right now for attendance/monitoring data — this is a "one bad night" risk, not a someday risk |
| Fix `report-svc` N+1 fan-out in `MANAGER_DASHBOARD` (`report-svc.controller.ts:1167-1201`) | M | Currently O(users × services) per dashboard load — will visibly degrade with your first mid-size customer |
| `support-svc` into `docker-compose.prod.yml` | S | It's "complete (local)" — just ship it, low effort high value |
| Auth refresh doesn't reload billing claims (`token.service.ts:292-298`) | M | Downgraded customers keep JWT-level entitlements for up to 2 days; fix refresh to refetch, or shorten access TTL |

Postgres consolidation to a managed cluster with replicas is real but is a Q2+ item, not urgent — don't let it compete for engineering time against Phase 0/1.

---

## Phase 3 — Integration platform (this is what makes you developer-credible, 6–8 weeks)

Jira and ClickUp's real moat isn't features, it's their ecosystems. You have zero public API surface right now (only workspace/platform JWT). Priority order:

1. **API keys + scoped auth** — `org_api_keys` table (prefix, hashed secret, scopes, expiry), `ApiKeyAuthGuard` parallel to JWT, per-key rate limits. (2 weeks)
2. **Formalize webhooks-out as a product surface** — you already have HMAC signing + BullMQ retries in `webhook.service.ts`, it's just buried inside `notif-svc`. Document a stable event catalog (`task.created`, `session.checked_out`, etc.), split public vs internal OpenAPI specs. (1–2 weeks, mostly documentation + light refactor)
3. **OAuth2 authorization server** for third-party apps (Zapier, Make, custom integrations) — client registration, redirect URIs, scopes, PKCE. (3 weeks)

Do these in this order — API keys unlock simple integrations immediately, OAuth is only needed once you want a real app marketplace.

---

## Phase 4 — Feature parity + your actual differentiators (ongoing, prioritize by sales feedback)

Don't try to build all of Jira's feature surface — you'll lose that race. Build the parity items that block deals, and lean hard into cross-domain integration, which neither competitor can copy without an acquisition.

**Parity gaps worth closing (roughly in order of how often they block a deal):**
1. Custom field definitions per project (schema exists as JSONB, needs a defined-fields table + validation)
2. Saved filters / custom dashboards (`saved_views`, `dashboard_widgets`)
3. Project/wiki templates (`POST /projects/from-template`)
4. Gantt/calendar views on top of existing task date data
5. Unified search (Meilisearch, fed by NATS events) — your current search is ILIKE fallback, this will visibly lag ClickUp
6. Custom automation builder beyond the 6 seeded templates
7. Recurring tasks (missing from schema entirely)

**Differentiator builds (this is your actual competitive edge — invest here once parity gaps stop blocking deals):**
1. Time timer → task worklog auto-sync (small, high visible value — "actual vs estimate" on every issue)
2. Meeting recordings linked to tasks (add `linkedTaskIds`/recording metadata to `meeting-svc`)
3. "Execution score" KPI combining monitoring + attendance + task completion — you already compute the pieces in `report-generator.service.ts`, this is a packaging/UI job more than new engineering
4. AI standup summaries pulling from comm + time + task data — new lightweight `insights-svc` job, not a rebuild

Market these explicitly as "replaces Jira + Toggl + Hubstaff + Notion + Zoom" — that positioning is worth more in early sales conversations than most of the parity features above.

---

## Also fix in the doc itself

Update `BACKEND_ARCHITECTURE.md` so it stops overstating status — a few claims there will bite you if a future engineer or an investor's technical diligence trusts the doc over the code:
- "Production-ready" for core PM/comms → downgrade until Phase 0 fixes land
- Redis rate limiting → currently global/IP only, not per-org
- The single-Postgres diagram → correct to "16 separate containers on one host"
- Entitlement refresh behavior → currently doesn't refetch billing on token refresh

---

## Suggested sequencing summary

```
Week 1        : Phase 0 (tenant isolation hotfixes) — all hands, ship immediately
Weeks 1–6     : Phase 1 (audit trail → GDPR → SSO/SCIM → rate limiting), Phase 2 running in parallel on a second track
Weeks 6–14    : Phase 3 (API keys → webhooks docs → OAuth)
Ongoing after : Phase 4, prioritized by what sales/support say is actually costing deals
```

If you want, I can turn any single phase (especially Phase 0 or the GDPR saga design) into detailed tickets with acceptance criteria you can drop straight into Jira or Linear.
