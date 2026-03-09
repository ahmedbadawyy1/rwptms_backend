# Postman - RWPTMS API Collections

## Admin APIs (Task 18)

### Setup

1. **Import** `Admin-APIs.postman_collection.json` into Postman.
2. **Edit collection variables:**
   - `baseUrl`: `http://localhost:3000` (or your gateway URL)
   - `accessToken`: Your JWT access token

## Getting a Token

1. Call `POST /v1/auth/login` with `{ "email": "...", "password": "..." }`.
2. Copy the `accessToken` from the response.
3. Paste it into the collection variable `accessToken`, or set it at folder/request level.

## Roles

- **Admin (Org Admin)**: Use a user with `org_admin` role. All `/v1/admin/*` endpoints require this.
- **Super Admin**: Use a user with `super_admin` role. All `/v1/super-admin/*` endpoints require this.

## Endpoints

### Admin (Org Admin)
| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/admin/policy` | Get org monitoring policy |
| PATCH | `/v1/admin/policy` | Update policy (intervalMins, retentionDays, etc.) |
| GET | `/v1/admin/policy/acknowledgements` | List policy acknowledgements |
| GET | `/v1/admin/audit-logs` | List audit logs (page, limit, startDate, endDate) |
| GET | `/v1/admin/audit-logs/:id` | Get single audit log |
| GET | `/v1/admin/agents` | List agent installations |
| POST | `/v1/admin/agents/:id/deregister` | Deregister agent |

### Super Admin
| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/super-admin/orgs` | List all organizations |
| PATCH | `/v1/super-admin/orgs/:orgId/plan` | Update org plan and maxUsers |
| GET | `/v1/super-admin/stats` | System stats (totalOrgs, totalUsers, uptime) |
| POST | `/v1/super-admin/agent-versions` | Publish agent version |

## WS Gateway (Task 19)

**Import** `WS-Gateway-APIs.postman_collection.json`.

- **baseUrl**: `http://localhost:3011` (ws-gateway port)
- **userId** / **projectId**: Set to real UUIDs when testing Join Room

### HTTP

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| POST | `/rooms/join` | None (internal) | Add user's socket to a project room. Body: `{ userId, projectId }`. Returns `{ joined: true \| false }`. |

### WebSocket (Socket.io)

Connect to `http://localhost:3011` with a Socket.io client. Handshake auth: `{ token: "YOUR_JWT" }`. Server emits: `employee:checkin`, `employee:checkout`, `employee:status`, `task:status_changed`, `task:comment_added`, `task:assigned`, `kpi:alert`, `report:export_ready`, `notification:new`, `policy:updated`, and `ping` (reply with `pong` within 10s). Use a separate Socket.io test script or Postman’s WebSocket for manual testing.

---

## Prerequisites

- Gateway running (e.g. `http://localhost:3000`)
- NATS, Redis running
- admin-svc, user-svc, agent-svc, ws-gateway as needed
- `rwptms_admin` database for admin APIs
