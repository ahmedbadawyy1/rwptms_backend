# Platform Tenant Provisioning — End-to-End Workflow

Guide for **Taskio staff** (admin portal) and **customer admins** after `POST /v1/platform/tenants`.

Companion docs: [33-taskio-admin-portal.md](./33-taskio-admin-portal.md), [36-multi-org-login.md](./36-multi-org-login.md), [01-auth.md](./01-auth.md).

---

## Overview

```mermaid
sequenceDiagram
  participant Op as Taskio operator
  participant Portal as admin.taskio.digital
  participant GW as Gateway
  participant Plat as platform-svc
  participant Auth as auth-svc
  participant User as user-svc
  participant Bill as billing-svc
  participant Admin as Customer admin

  Op->>Portal: Create tenant form
  Portal->>GW: POST /v1/platform/tenants
  GW->>Plat: platform.provision_tenant
  Plat->>Auth: provision_tenant_admin
  alt new email
    Auth-->>Plat: userId, linkedExistingAccount false
  else existing email
    Auth-->>Plat: userId, linkedExistingAccount true
  end
  Plat->>User: provision_tenant (org + membership)
  alt new email
    Plat->>Auth: create_tenant_invite
    Auth-->>Plat: inviteToken
  end
  Plat->>Bill: create_free_subscription (+ optional plan upgrade)
  Plat-->>Portal: workspaceUrl, inviteToken?, message
  alt new email
    Admin->>GW: POST /auth/invite/accept (set password)
    Admin->>GW: POST /auth/login
  else existing email
    Admin->>GW: POST /auth/login (existing password)
  end
  Admin->>Admin: Redirect to workspaceUrl
```

---

## Step 1 — Operator creates tenant (admin portal)

**API:** `POST /v1/platform/tenants`  
**Auth:** Platform JWT (`aud: platform`), role `platform_admin`

```json
{
  "orgName": "Integrity EG",
  "adminEmail": "aelsobky@integrityeg.com",
  "adminFirstName": "Ahmed",
  "adminLastName": "Sobky",
  "timezone": "Africa/Cairo",
  "planSlug": "free",
  "seats": 1,
  "sendInviteEmail": true
}
```

**Required services running:** gateway, platform-svc, auth-svc, user-svc, billing-svc, NATS, Postgres.

---

## Step 2 — Backend provisioning (automatic)

| Step | Service | What happens |
|------|---------|----------------|
| A | auth-svc | Resolve or create global `auth_users` row for `adminEmail` |
| B | user-svc | Create `organizations` row + `users` membership (`org_admin`) |
| C | auth-svc | For **new** emails only: create invite token scoped to org |
| D | billing-svc | `CREATE_FREE_SUBSCRIPTION`; upgrade if `planSlug` ≠ `free` |
| E | platform-svc | Audit log `tenant.provision` |

**Success response fields:**

| Field | Meaning |
|-------|---------|
| `orgId` | New organization UUID |
| `slug` | Workspace subdomain slug |
| `workspaceUrl` | e.g. `https://integrity-eg.taskio.digital` |
| `adminUserId` | Org-specific membership id (`users.id`) |
| `authUserId` | Global login id (`auth_users.id`) |
| `linkedExistingAccount` | `true` if admin email already had an account |
| `inviteToken` | Present for **new** emails — use in invite link |
| `message` | Human-readable next step |

---

## Passwords — critical rules

### There is NO operator-visible “tenant password” in the API

The platform **does not return a cleartext password** in the provision response (by design). Admins get access through one of the paths below.

### Path A — New admin email (`linkedExistingAccount: false`)

| Step | Who | Action |
|------|-----|--------|
| 1 | Operator | Copy `inviteToken` from provision response **or** rely on `sendInviteEmail` |
| 2 | Customer admin | Open invite URL: `{PUBLIC_APP_URL}/invite?token={inviteToken}` |
| 3 | Customer admin | `POST /v1/auth/invite/accept` — set **password**, first name, last name |
| 4 | Customer admin | `POST /v1/auth/login` with that email + password |
| 5 | Browser | Redirect to `workspaceUrl` |

The admin **chooses their own password** on the invite page. No default password is emailed unless you build that separately.

### Path B — Existing admin email (`linkedExistingAccount: true`)

| Step | Who | Action |
|------|-----|--------|
| 1 | Operator | Provision succeeds with `linkedExistingAccount: true` |
| 2 | Customer admin | `POST /v1/auth/login` at `login.taskio.digital` with **their existing password** |
| 3 | If 2+ orgs | Org picker → select new workspace |
| 4 | Browser | Redirect to `workspaceUrl` |

**No new password is created.** They use the same credentials as their other Taskio workspaces (Jira-style multi-org).

### Path C — Self-serve register (not platform provision)

Customer uses `POST /v1/auth/register` — separate flow; not covered here.

---

## Example: `aelsobky@integrityeg.com`

From your server logs at provision time:

- Email **already exists** in `auth_users` → should use **Path B** (existing password).
- Provisioning **failed** (`PROVISION_FAILED` / duplicate key / `auth_user_id` null) → **tenant was not fully created** in that attempt.
- **There is no provisioning-generated password** for this email.

**What the admin should do after a successful retry:**

1. Log in at `login.taskio.digital` with `aelsobky@integrityeg.com` + **password they already use** for Taskio.
2. If org picker appears, select the new org (e.g. “Integrity EG”).
3. Go to `workspaceUrl` from the provision response.

**If they never set a password** (account still `invited` from an old broken provision):

- Operator sends a new invite from the org (`POST /v1/users/invite` as org_admin) **or**
- Use forgot-password: `POST /v1/auth/forgot-password`

---

## Step 3 — Customer admin first login

See [36-multi-org-login.md](./36-multi-org-login.md).

```
login.taskio.digital
  → POST /v1/auth/login { email, password }
  → single org: tokens + workspaceUrl
  → multiple orgs: org_selection_required → pick org → tokens + workspaceUrl
  → window.location = workspaceUrl
```

On workspace subdomain (`{slug}.taskio.digital`), login can auto-select the org from the host.

---

## Error handling (operator)

| HTTP | Code | Meaning | Action |
|------|------|---------|--------|
| 201 | — | Success | Follow password path A or B above |
| 400 | `VALIDATION_ERROR` | Bad form data | Fix org name, email format |
| 403 | `ACCOUNT_SUSPENDED` | Admin account suspended | Reactivate or use different email |
| 409 | `CONFLICT` / `PROVISION_CONFLICT` | Data conflict | Check logs; may need DB cleanup |
| 500 | `PROVISION_FAILED` | Step failed | See checklist below |

**Common causes of `PROVISION_FAILED`:**

- auth-svc / user-svc / platform-svc not running or **duplicate processes** on NATS
- Stale code after `git pull` — restart watch processes
- Partial failed attempt left orphan rows — retry after service restart

---

## Operator checklist before retry

```bash
# One process per service (example)
pgrep -fl "dist/apps/(auth-svc|user-svc|platform-svc)"

# Rebuild shared lib after pattern changes
pnpm build:shared

# Restart if needed
# auth-svc, user-svc, platform-svc, billing-svc, gateway
```

---

## Admin portal — frontend TODO (incomplete UX)

The backend flow is implemented; the **admin portal UI** should still:

| # | Screen / action |
|---|-----------------|
| 1 | Show `message` from provision response |
| 2 | If `linkedExistingAccount: false`, display invite link: `{VITE_PUBLIC_APP_URL}/invite?token={inviteToken}` + copy button |
| 3 | If `linkedExistingAccount: true`, show: “Admin signs in with existing password at login.taskio.digital” |
| 4 | Link to `workspaceUrl` after success |
| 5 | Map API errors (`VALIDATION_ERROR`, `ACCOUNT_SUSPENDED`, `PROVISION_FAILED`) to user-friendly toasts |
| 6 | Do **not** expect a `password` field in the API response |

---

## Database tables touched

| Table | Service | Row |
|-------|---------|-----|
| `auth_users` | auth-svc | Global login (one per email) |
| `invitation_tokens` | auth-svc | Invite for new admins (org-scoped, `role: org_admin`) |
| `organizations` | user-svc | Tenant workspace |
| `users` | user-svc | Membership (`auth_user_id` → `auth_users.id`) |
| `org_subscriptions` | billing-svc | Free or paid plan |

---

## Related APIs

| Action | Endpoint |
|--------|----------|
| Platform provision | `POST /v1/platform/tenants` |
| Invite accept (customer) | `POST /v1/auth/invite/accept` |
| Login | `POST /v1/auth/login` |
| List orgs (switcher) | `GET /v1/auth/memberships` |
| Invite user to org | `POST /v1/users/invite` (org_admin) |
