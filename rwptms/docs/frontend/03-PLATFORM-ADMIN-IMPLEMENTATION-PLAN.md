# Taskio Company Admin Portal — Implementation Plan

**Portal:** `https://admin.taskio.digital` (`rwptms/admin-portal`)  
**API:** `https://api.taskio.digital/v1/platform`  
**Current completion:** ~72% (per [35-admin-portal-feature-status.md](../../35-admin-portal-feature-status.md))  
**Target:** 100% shippable control plane for Taskio staff

---

## Goal

Finish the **company (platform) admin portal** so Taskio staff can:

1. Provision and manage customer tenants
2. Configure SaaS plans, pricing, and coupons
3. Operate support and compliance workflows
4. Monitor platform health and revenue

**Do not** build customer workspace features (tasks, Kanban, etc.) in this app.

---

## Build order (recommended)

Finish in **4 phases**. Each phase is shippable and unblocks the next.

```mermaid
flowchart LR
  P1[Phase 1 Foundation] --> P2[Phase 2 Revenue]
  P2 --> P3[Phase 3 Operations]
  P3 --> P4[Phase 4 Polish]
```

---

## Phase 1 — Foundation (Week 1) — **START HERE**

**Outcome:** Any operator can log in; admins can provision tenants; support can view tenants.

| Priority | Module | Backend service | Routes | Status |
|:--------:|--------|-----------------|--------|--------|
| P0 | Auth shell + role guards | platform-svc | `/login`, guards | ✅ Done — verify refresh |
| P0 | Sidebar by role | gateway | — | 🟡 Hide admin-only nav for support |
| P0 | Tenant list | platform-svc | `/tenants` | ✅ Done |
| P0 | Tenant detail (overview) | platform-svc | `/tenants/:orgId` | ✅ Done |
| P0 | Activate / deactivate | platform-svc | `PATCH .../status` | ✅ Done |
| P1 | **Provision wizard** | platform-svc + user + billing | `POST /tenants` | 🟡 Polish success states |
| P1 | Dashboard stats | platform-svc | `GET /stats` | 🟡 Show all fields |
| P1 | Link tenant → workspace URL | — | — | Open `workspaceUrl` in new tab |

### Phase 1 deliverables

- [ ] `usePlatformRole()` — `isAdmin`, `isSupport`
- [ ] Sidebar: support sees Tenants, Support, Audit, Dashboard only
- [ ] Provision success screen: invite link, `linkedExistingAccount` copy
- [ ] Error handling: `PROVISION_FAILED`, `ACCOUNT_SUSPENDED`, `VALIDATION_ERROR`
- [ ] Tenant detail: copy slug, workspace URL, admin email

**Doc:** [apps/platform-svc/platform-admin-portal.md](./apps/platform-svc/platform-admin-portal.md)

---

## Phase 2 — Revenue & SaaS (Week 2)

**Outcome:** Admins manage monetization without engineering help.

| Priority | Module | Backend service | Routes | Status |
|:--------:|--------|-----------------|--------|--------|
| P0 | **Dashboard analytics** | billing-svc | `GET /analytics` | ❌ Not built |
| P0 | Plan list + publish | billing-svc | `/plans` | 🟡 Partial |
| P0 | Plan editor (features + pricing) | billing-svc | `PUT .../features`, `.../pricing` | 🟡 Add `limitValue` |
| P1 | Feature catalog | billing-svc | `/features` | 🟡 Create only |
| P1 | Subscriptions table | billing-svc | `/subscriptions` | 🟡 Filters |
| P1 | Tenant subscription tab | billing-svc | `PATCH .../subscription` | ✅ Done |
| P1 | Feature overrides tab | billing-svc | `.../feature-overrides` | 🟡 Add `limitValue` |
| P2 | **Coupons CRUD** | billing-svc | `/coupons` | 🟡 Stub → full |

### Phase 2 deliverables

- [ ] MRR card + subscription status chart on dashboard
- [ ] Plan editor: feature matrix with `enabled` + `limitValue` per row
- [ ] Publish to Stripe with confirmation + error display
- [ ] Subscriptions page: filter by `active`, `trialing`, `past_due`
- [ ] Coupons: list, create form, deactivate via PATCH
- [ ] Tenant overrides: add numeric limit field

**Doc:** [apps/billing-svc/platform-admin-portal.md](./apps/billing-svc/platform-admin-portal.md)

---

## Phase 3 — Operations (Week 3)

**Outcome:** Support team runs tickets; admins handle compliance and ops tools.

| Priority | Module | Backend service | Routes | Status |
|:--------:|--------|-----------------|--------|--------|
| P0 | **Support queue** | support-svc | `/support/tickets` | 🟡 Stub |
| P0 | Ticket detail + reply | support-svc | messages, status, assign | ❌ Not built |
| P1 | Audit log filters | platform-svc | `/audit-events` | 🟡 Partial |
| P1 | GDPR deletion approvals | compliance-svc | `/compliance/deletion-requests` | ❌ Not built |
| P2 | Agent version publish | agent-svc | `/agent-versions` | ❌ Not built |
| P2 | Report backfill | report-svc | `/reports/backfill-daily` | ❌ Not built |

### Phase 3 deliverables

- [ ] Support: queue tabs (open / in progress / waiting / resolved)
- [ ] Ticket thread UI with operator vs customer messages
- [ ] Assign ticket to operator (dropdown from `GET /operators`)
- [ ] Link ticket `orgId` → tenant detail
- [ ] Audit: date range + operator filters; expandable diff
- [ ] Compliance: deletion approval queue (admin only)
- [ ] Operations section: agent publish + report backfill forms

**Docs:** [support-svc](./apps/support-svc/platform-admin-portal.md) · [compliance-svc](./apps/compliance-svc/platform-admin-portal.md) · [agent-svc](./apps/agent-svc/platform-admin-portal.md) · [report-svc](./apps/report-svc/platform-admin-portal.md)

---

## Phase 4 — Polish & ship (Week 4)

**Outcome:** Production-ready admin portal.

| Task | Details |
|------|---------|
| Operators CRUD | ✅ Done — regression test |
| Enterprise tenant tab | `PATCH /tenants/:id/tenant` — tier, notes |
| Offer edit UI | `PATCH /offers/:offerId` |
| Empty states | All list pages |
| Loading / error boundaries | Per route |
| E2E smoke | Login → provision → plan publish → support reply |
| Deploy | `admin.taskio.digital`, CORS, env vars |

---

## Services with NO admin UI (reference only)

These backend apps are **customer-portal only**. Platform admin controls them via **feature overrides** on tenant detail:

| Service | Override keys |
|---------|---------------|
| project-svc, task-svc | `core.pm`, `pm.scrum`, `pm.epics` |
| time-svc | `hr.attendance`, `hr.leave`, `hr.shifts` |
| agent-svc, screenshot-svc | `monitor.agent`, `monitor.screenshots` |
| comm-svc, meeting-svc | `core.chat`, `collab.voice`, `collab.meetings` |
| notion-svc | `workspace.notion` |
| notif-svc | `integrations.webhooks` |

See per-app `platform-admin-portal.md` in [apps/README.md](./apps/README.md).

---

## Dev prerequisites (every sprint)

```bash
docker compose up -d postgres-platform postgres-billing postgres-support nats redis
pnpm run start:dev                    # gateway
pnpm run start:dev:platform-svc
pnpm run start:dev:billing-svc
pnpm run start:dev:support-svc
cd admin-portal && pnpm dev
```

---

## Definition of done (portal complete)

- [ ] All 39 platform API routes have UI or documented N/A
- [ ] `platform_support` cannot see admin-only write actions
- [ ] Provision → customer can log in on `workspaceUrl`
- [ ] Plan publish syncs to Stripe
- [ ] Support ticket lifecycle works end-to-end
- [ ] Dashboard shows MRR + tenant counts
- [ ] No calls to `/v1/super-admin/*` or customer `/v1/auth/login`

---

## Related documents

| Doc | Purpose |
|-----|---------|
| [04-PLATFORM-ADMIN-USER-STORIES.md](./04-PLATFORM-ADMIN-USER-STORIES.md) | User stories by epic |
| [02-TASKIO-PLATFORM-ADMIN-PORTAL.md](./02-TASKIO-PLATFORM-ADMIN-PORTAL.md) | Route map |
| [apps/README.md](./apps/README.md) | Per-service platform specs |
| [35-admin-portal-feature-status.md](../../35-admin-portal-feature-status.md) | API ↔ UI status matrix |
