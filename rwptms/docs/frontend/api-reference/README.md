# API Reference — Request & Response Contracts

Endpoint-level contracts, **one file per backend app**. Every route documents:

- **Auth / role** — who can call it
- **Request** — path params, query, body
- **Response `data`** — shape to parse in the UI
- **Errors** — codes to handle
- **Frontend** — what to do with the result

Universal envelope, headers, and error handling: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

---

## Per-app references

| App | Gateway paths | Plane |
|-----|---------------|-------|
| [auth-svc](./auth-svc.md) | `/v1/auth`, `/v1/oauth`, `/v1/integrations` | Customer |
| [user-svc](./user-svc.md) | `/v1/users`, `/v1/teams`, `/v1/organizations` | Customer |
| [project-svc](./project-svc.md) | `/v1/projects`, `/v1/views` | Customer |
| [task-svc](./task-svc.md) | `/v1/tasks` | Customer |
| [time-svc](./time-svc.md) | `/v1/time` | Customer |
| [agent-svc](./agent-svc.md) | `/v1/agent`, `/v1/activity` | Customer + Agent |
| [screenshot-svc](./screenshot-svc.md) | `/v1/screenshots` | Customer |
| [report-svc](./report-svc.md) | `/v1/reports`, `/v1/insights`, `/v1/dashboard` | Customer |
| [notif-svc](./notif-svc.md) | `/v1/notifications` (+ webhooks) | Customer |
| [comm-svc](./comm-svc.md) | `/v1/channels`, `/v1/messages`, `/v1/voice` | Customer |
| [notion-svc](./notion-svc.md) | `/v1/notion/*`, `/v1/public/notion/*` | Customer |
| [meeting-svc](./meeting-svc.md) | `/v1/meetings`, `/v1/public/meetings` | Customer |
| [billing-svc](./billing-svc.md) | `/v1/billing`, `/v1/platform/*` builder | Both |
| [admin-svc](./admin-svc.md) | `/v1/admin`, `/v1/monitoring`, `/v1/app-classifications` | Customer |
| [compliance-svc](./compliance-svc.md) | `/v1/compliance`, `/v1/enterprise`, `/v1/scim/v2` | Both |
| [support-svc](./support-svc.md) | `/v1/support`, `/v1/platform/support` | Both |
| [platform-svc](./platform-svc.md) | `/v1/platform/*` (core) | Platform |
| [ws-gateway](./ws-gateway.md) | `wss://` Socket.IO | Customer |
| [search](./search.md) | `/v1/search` | Customer |

---

## Aggregate: whole platform plane

Every `/v1/platform/*` operator route (tenants, plan builder, coupons, support,
compliance, operators) in a single file:

**[platform-admin-api.md](./platform-admin-api.md)**

---

## Conventions

| Plane | Token fields in `data` | Base URL |
|-------|------------------------|----------|
| Customer workspace | `access_token`, `refresh_token` (snake_case) | `/v1/*` |
| Platform admin | `accessToken`, `refreshToken` (camelCase) | `/v1/platform/*` |

Always read `data` from the envelope — never the raw HTTP body root.
For SCIM (`/v1/scim/v2`) responses follow the SCIM schema, not the app envelope.

---

## Source of truth

These docs are hand-mapped from the gateway controllers. For exhaustive field lists,
cross-check the live OpenAPI spec: `GET /api/docs-json` (or `/api/docs` UI).
Legacy narrative docs live under [../../api/](../../api/).
