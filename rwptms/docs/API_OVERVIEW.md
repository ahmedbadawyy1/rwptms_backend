# API Overview

## Document Information

| Field | Value |
|-------|-------|
| **System** | RWPTMS / Taskio API Gateway |
| **Version** | `0.0.1` |
| **Document Version** | 1.0 |
| **Date** | 13 July 2026 |
| **Base path** | `/v1` |
| **Interactive docs** | `/api/docs` (Swagger) |

Deep per-domain contracts: `docs/api/*.md` and `docs/API_FOR_FRONTEND.md`.

---

## 1. Communication Model

```mermaid
flowchart LR
  Client --> Gateway
  Gateway -->|NATS| Services
  Client --> WSGateway
  WSGateway -->|NATS| Services
```

- **REST:** HTTPS → `gateway`
- **Realtime:** Socket.IO → `ws-gateway`
- **Internal:** NATS between microservices

Clients must not call microservice ports directly.

---

## 2. Response Envelope

**Success**

```json
{
  "success": true,
  "data": {},
  "meta": { "page": 1, "perPage": 20, "total": 100 },
  "requestId": "..."
}
```

**Error**

```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Human-readable message",
    "request_id": "..."
  }
}
```

---

## 3. Authentication Planes

| Plane | Header | JWT `aud` | Prefix |
|-------|--------|-----------|--------|
| Workspace | `Authorization: Bearer <access_token>` | `workspace` | `/v1/*` (except platform & SCIM specials) |
| Platform | `Authorization: Bearer <platform_token>` | `platform` | `/v1/platform/*` |
| Public | None | — | login/register/forgot, public meetings/notion, billing plans |
| Agent / API key / OAuth | Specialized guards | — | Agent and integration routes |

Cross-plane tokens are rejected with `401`.

---

## 4. Gateway Controller Domains

Controllers live under `apps/gateway/src/controllers/`.

| Prefix | Domain |
|--------|--------|
| `/v1/auth` | Authentication, MFA, sessions, invite accept |
| `/v1/users`, `/v1/organizations`, `/v1/teams` | People and org structure |
| `/v1/projects` | Projects, boards, members |
| `/v1/tasks` | Issues/tasks |
| `/v1/time` | Attendance, breaks, task timers, HR flows |
| `/v1/agent` | Desktop agent |
| `/v1/activity` | Activity queries |
| `/v1/screenshots` | Screenshot metadata and media |
| `/v1/reports` | Productivity reports and exports |
| `/v1/notifications` | In-app notifications, preferences, webhooks |
| `/v1/admin` | Org admin policy, audit, agents |
| `/v1/monitoring` | Monitoring policy views |
| `/v1/app-classifications` | Application productivity classification |
| `/v1/channels`, messages, voice | Communication |
| `/v1/notion/pages`, `/v1/public/notion/pages` | Wiki |
| `/v1/meetings`, `/v1/public/meetings` | Meetings |
| `/v1/billing` | Plans, checkout, subscription |
| `/v1/support` | Customer support tickets |
| `/v1/compliance`, `/v1/enterprise` | GDPR / enterprise stubs |
| `/v1/scim/v2` | SCIM provisioning |
| `/v1/integrations`, `/v1/oauth` | Integrations |
| `/v1/search` | Search |
| `/v1/dashboard` | Employee dashboard |
| `/v1/views`, `/v1/dashboards` | Saved views / widgets |
| `/v1/insights` | Manager insights |
| `/v1/super-admin` | Legacy plan builder paths (prefer platform) |
| `/v1/platform/*` | Platform control plane |

---

## 5. Auth Endpoints (summary)

| Method | Path | Auth |
|--------|------|------|
| POST | `/auth/register` | Public |
| POST | `/auth/login` | Public |
| POST | `/auth/login/select-org` | Public (login session) |
| POST | `/auth/refresh` | Public body token |
| POST | `/auth/logout` | Bearer |
| POST | `/auth/logout-all` | Bearer |
| GET | `/auth/me` | Bearer |
| PATCH | `/auth/me` | Bearer |
| POST | `/auth/change-password` | Bearer |
| POST | `/auth/forgot-password` | Public |
| POST | `/auth/reset-password` | Public |
| POST | `/auth/invite/accept` | Public |
| POST | `/auth/mfa/*` | Mixed |
| GET | `/auth/memberships` | Bearer |
| POST | `/auth/switch-org` | Bearer |
| GET | `/auth/sessions` | Bearer |

Full field contracts: `docs/api/01-auth.md`.

---

## 6. Platform Endpoints (summary)

| Area | Prefix |
|------|--------|
| Auth | `/v1/platform/auth` |
| Stats / analytics | `/v1/platform/stats`, `/v1/platform/analytics` |
| Tenants | `/v1/platform/tenants` |
| Plans / features / subscriptions | `/v1/platform/...` (plan builder controllers) |
| Coupons | `/v1/platform/coupons` |
| Support | `/v1/platform/support` |
| Compliance | `/v1/platform/compliance` |
| Audit | `/v1/platform/audit-events` |

See [ADMIN_GUIDE.md](./ADMIN_GUIDE.md) and `docs/api/33-taskio-admin-portal.md`.

---

## 7. Entitlement and Quota Errors

Guarded routes may return feature/plan errors such as `FEATURE_NOT_AVAILABLE` when JWT `entitlements[]` lacks the required `FeatureKey`. Quota guards may reject actions exceeding plan limits — exact codes: see billing/quota docs (`docs/api/38-usage-quotas-support-billing.md`).

---

## 8. Realtime Events (examples)

Consumed via `ws-gateway` Socket.IO (non-exhaustive):

| Event family | Examples |
|--------------|----------|
| Presence / time | `employee:status`, `employee:checkin`, `employee:checkout` |
| KPI | `kpi:alert` |
| Communication | `message:new`, `voice:*`, `channel:join` / `leave` |
| Notifications | `notification.created` (via NATS → clients as implemented) |

Exact client subscription names: confirm against `docs/FRONTEND_REALTIME_INTEGRATION_2026.md` and ws-gateway code.

---

## 9. Webhooks (outbound)

Configured via notification webhook APIs. Delivery headers:

- `X-RWPTMS-Event`
- `X-RWPTMS-Delivery`
- `X-RWPTMS-Signature` (`sha256=<hmac>`)

Events: `task_created`, `task_updated`, `task_completed`, `report_ready`, `kpi_breach`, `test`.

Details: `docs/NOTIFICATIONS_AND_WEBHOOKS.md`.

---

## 10. Postman

Collections under `rwptms/postman/` — see `postman/README.md`.

---

## 11. Related Documents

- [USER_GUIDE.md](./USER_GUIDE.md)
- `docs/SYSTEM_OVERVIEW_AND_API_GUIDE.md`
- `docs/api/00-common-types.md`
- `docs/RPC_ERROR_CONTRACT.md`
