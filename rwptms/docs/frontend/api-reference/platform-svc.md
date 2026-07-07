# platform-svc — API Reference

Gateway paths: **`/v1/platform/auth`**, **`/v1/platform/tenants`**, **`/v1/platform`** (stats, audit, operators), **`/v1/platform/analytics`**
Auth: Platform JWT (`aud: platform`). Token fields **camelCase** (`accessToken`).

> platform-svc is the **core of the company admin portal**. The complete request/response
> contract for **every** `/v1/platform/*` route (including billing, support, compliance
> operator routes) lives in **[platform-admin-api.md](./platform-admin-api.md)**.

---

## Core platform-svc routes

### Auth — `/v1/platform/auth`
| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/login` | `{ email, password }` | `{ accessToken, refreshToken, expiresIn, operatorId, role }` |
| POST | `/refresh` | `{ refreshToken }` | New token pair |
| POST | `/logout` | — | `{ message }` |

### Tenants — `/v1/platform/tenants`
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/tenants` | support+ | List tenants (`?page=&limit=&search=&isActive=`) |
| GET | `/tenants/:orgId` | support+ | `{ org, subscription, entitlements }` |
| POST | `/tenants` | admin | Provision tenant + admin |
| PATCH | `/tenants/:orgId/status` | admin | Activate/deactivate |
| PATCH | `/tenants/:orgId/subscription` | admin | Enterprise override |
| PATCH | `/tenants/:orgId/tenant` | admin | Tier / custom domain |

### Admin ops — `/v1/platform`
| Method | Path | Role | Purpose |
|--------|------|------|---------|
| GET | `/stats` | support+ | System aggregates |
| GET | `/analytics` | support+ | MRR, subscriptions, tenants |
| GET | `/audit-events` | support+ | Operator audit log |
| GET | `/operators` | admin | List operators |
| POST | `/operators` | admin | Create operator |
| PATCH | `/operators/:operatorId/status` | admin | Suspend/reactivate |

**Provision request/response, tenant detail shapes, analytics fields, and audit event
schema are documented in full in [platform-admin-api.md](./platform-admin-api.md).**

---

## Related platform routes (other services)

| Domain | Doc |
|--------|-----|
| Plan builder, coupons, feature overrides | [billing-svc.md](./billing-svc.md) → [platform-admin-api.md](./platform-admin-api.md) |
| Support queue | [support-svc.md](./support-svc.md) |
| GDPR deletion approval | [compliance-svc.md](./compliance-svc.md) |
| Agent version publish, report backfill | [agent-svc.md](./agent-svc.md) · [report-svc.md](./report-svc.md) |

---

## Frontend

- [../apps/platform-svc/platform-admin-portal.md](../apps/platform-svc/platform-admin-portal.md)
- [../02-TASKIO-PLATFORM-ADMIN-PORTAL.md](../02-TASKIO-PLATFORM-ADMIN-PORTAL.md)
