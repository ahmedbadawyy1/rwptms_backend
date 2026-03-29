# Screenshot & monitoring policy — frontend integration

This document describes how **org-wide** screenshot capture is controlled in the API, and how the **web portal** and **desktop agent** should use it.

Screenshots are **not** toggled per user in the current API: a single **monitoring policy** row exists per **organization**. Turning capture on or off applies to **all** members of that org (subject to plan rules when **enabling** capture).

---

## Concepts

| Concept | Meaning |
|--------|---------|
| **Policy** | Org settings in `monitoring_policies`: `screenshotsEnabled`, interval, retention, idle threshold, window titles, whether employees may view their own gallery. |
| **Who reads** | Any authenticated user in the org (`GET` policy). Employees need this to hide/show UI; the **agent** uses `GET /v1/agent/config` (same underlying policy, cached in agent-svc). |
| **Who updates** | **Manager**, **org admin**, and **super admin** (`PATCH` policy). **Employees** cannot change org policy. |
| **Plan gate** | Turning **`screenshotsEnabled` to `true`** may fail if the org **plan** does not support screenshots (non–`free` plan required in admin-svc). Turning **off** is not plan-gated. |

---

## APIs (gateway base: `/v1`)

### 1. Read policy (all roles)

Use **one** of these; they return the same org policy for the JWT’s `organizationId`.

| Method | Path | Auth |
|--------|------|------|
| `GET` | `/monitoring/policy/me` | Bearer |
| `GET` | `/admin/policy` | Bearer |

**Typical use:**

- **Employee portal:** `GET /v1/monitoring/policy/me` — show/hide “My screenshots”, display notices, read `employeesCanViewOwn`.
- **Admin / manager settings screen:** same `GET` (or `/admin/policy`) before rendering the form.
- **Desktop agent:** prefer **`GET /v1/agent/config`** — aggregates policy for capture interval and enabled flag (see agent docs).

**Response shape (camelCase fields from monitoring policy entity), e.g.:**

```json
{
  "success": true,
  "data": {
    "id": "…",
    "organizationId": "…",
    "screenshotsEnabled": true,
    "screenshotIntervalMins": 10,
    "screenshotRetentionDays": 30,
    "idleThresholdMins": 5,
    "trackWindowTitles": true,
    "employeesCanViewOwn": true,
    "policyVersion": 3,
    "policyAcknowledgedAt": null,
    "createdAt": "…",
    "updatedAt": "…"
  }
}
```

---

### 2. Update policy (manager, org admin, super admin only)

| Method | Path | Body |
|--------|------|------|
| `PATCH` | `/admin/policy` | JSON partial update |

**DTO fields** (all optional; send only what changes):

| Field | Type | Notes |
|-------|------|--------|
| `screenshotsEnabled` | boolean | Set `true` to allow capture + uploads; `false` to disable. Enabling may return an error if the org plan does not support screenshots. |
| `intervalMins` | number | 1–60 — minimum minutes between screenshot uploads (maps to `screenshotIntervalMins`). |
| `retentionDays` | number | 7–365 — storage retention. |
| `idleThresholdMins` | number | 1–30 — idle detection for monitoring. |
| `trackWindowTitles` | boolean | Whether window titles are collected. |
| `employeesCanViewOwn` | boolean | UX flag: if `false`, hide employee “my screenshots” gallery in the product (server still enforces row-level access on list APIs). |

**Example — enable screenshots with a 5-minute interval:**

```http
PATCH /v1/admin/policy
Authorization: Bearer <access_token>
Content-Type: application/json

{
  "screenshotsEnabled": true,
  "intervalMins": 5
}
```

**Errors:** `403` if the user is only an **employee**. Business-rule errors from admin-svc (e.g. plan does not support screenshots) appear as `4xx` with a message in the standard error envelope.

---

## Frontend flows

### A. Admin / manager “Monitoring & screenshots” settings

1. On load: `GET /v1/admin/policy` (or `/v1/monitoring/policy/me`).
2. Bind form to `data`: toggles for `screenshotsEnabled`, `trackWindowTitles`, `employeesCanViewOwn`, numeric fields with validation ranges above.
3. Save: `PATCH /v1/admin/policy` with only changed fields.
4. After success, agents will pick up policy via `GET /v1/agent/config` (short Redis TTL); desktop app may need a heartbeat or next poll to reflect changes.

### B. Employee dashboard / “My screenshots”

1. `GET /v1/monitoring/policy/me`.
2. If `screenshotsEnabled === false`, show copy that org capture is off; hide upload-related UI if any.
3. If `employeesCanViewOwn === false`, hide the employee screenshots page or show “Contact your admin” (listing APIs still scope by role; this flag is product guidance).
4. List assets with `GET /v1/screenshots` as documented in [07-screenshots.md](./07-screenshots.md).

### C. Desktop agent

- Use **`GET /v1/agent/config`** for capture interval and enabled state (do not require users to call admin routes).
- If capture is disabled server-side, `POST /v1/screenshots/upload` returns `SCREENSHOTS_DISABLED` — see [13-screenshots-agent-and-portal.md](./13-screenshots-agent-and-portal.md).

---

## Types (TypeScript)

See `MonitoringPolicy` and `UpdatePolicyRequest` in [frontend-types.ts](./frontend-types.ts).

---

## Related docs

- [07-screenshots.md](./07-screenshots.md) — list, upload, thumbnails, reconcile.
- [13-screenshots-agent-and-portal.md](./13-screenshots-agent-and-portal.md) — agent upload flow and portal listing.
