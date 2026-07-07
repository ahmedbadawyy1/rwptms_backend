# Multi-Org Login (Jira-Style)

One email + password can belong to **multiple customer organizations**. After credentials are verified, the user either lands in their only workspace or picks an org, then receives a **workspace JWT scoped to that org** and is redirected to `{slug}.taskio.digital`.

Companion docs: [01-auth.md](./01-auth.md), [35-customer-portal-saas-frontend-guide.md](./35-customer-portal-saas-frontend-guide.md).

---

## Architecture

| Concept | Storage | Notes |
|---------|---------|-------|
| Global identity | `auth_users` (auth-svc) | Email unique globally; one password |
| Org membership | `users` row per org (user-svc) | Linked via `users.auth_user_id` → `auth_users.id` |
| JWT `sub` | Selected org's `users.id` | Membership id, not global auth id |
| JWT `org` | Organization id | Unchanged |

---

## Hostnames

| Host | Purpose |
|------|---------|
| `login.taskio.digital` | Central login — org picker when user has 2+ memberships |
| `{slug}.taskio.digital` | Workspace SPA — auto-selects org from subdomain on login |
| `portal.taskio.digital` | Marketing / signup (no tenant slug) |

The gateway `TenantResolverMiddleware` treats `login`, `portal`, `api`, `ws`, `rtc`, `app`, and `admin` as **non-tenant** subdomains (`workspaceSlug = null`).

---

## Login flow

```mermaid
sequenceDiagram
  participant UI as login.taskio.digital
  participant GW as Gateway
  participant Auth as auth-svc
  participant User as user-svc

  UI->>GW: POST /v1/auth/login { email, password }
  GW->>Auth: AUTH.LOGIN
  Auth->>User: LIST_MEMBERSHIPS_FOR_AUTH_USER
  alt single org
    Auth-->>UI: access_token, refresh_token, workspaceUrl
    UI->>UI: redirect to workspaceUrl
  else multiple orgs
    Auth-->>UI: org_selection_required + login_session + memberships[]
    UI->>UI: show org cards
    UI->>GW: POST /v1/auth/login/select-org { login_session, orgId }
    Auth-->>UI: tokens + workspaceUrl
    UI->>UI: redirect to workspaceUrl
  end
```

### Step 1 — credentials only

```http
POST /v1/auth/login
Content-Type: application/json

{
  "email": "john@example.com",
  "password": "..."
}
```

**Outcomes:**

| Case | Response `data` |
|------|-----------------|
| Invalid password | 401 `UNAUTHORIZED` |
| MFA enabled | `{ status: "mfa_required", mfa_token }` |
| 0 active orgs | 403 `NO_ORG_ACCESS` |
| 1 active org | `{ access_token, refresh_token, orgId, slug, role, workspaceUrl }` |
| 2+ active orgs | `{ status: "org_selection_required", login_session, memberships[] }` |

`memberships[]` shape:

```ts
{
  orgId: string;
  orgName: string;
  slug: string;
  role: 'org_admin' | 'manager' | 'employee';
  workspaceUrl: string;  // e.g. https://acme.taskio.digital
}
```

### Step 2 — org selection (pick one)

**Option A — login session (recommended):**

```http
POST /v1/auth/login/select-org
{ "login_session": "...", "orgId": "..." }
```

`login_session` expires in **5 minutes**. No password re-entry.

**Option B — password retry:**

```http
POST /v1/auth/login
{ "email": "...", "password": "...", "orgId": "..." }
```

### Subdomain auto-select

On `https://acme.taskio.digital`, the gateway injects `workspaceSlug=acme` from the host. Login with email/password **without** `orgId` selects the matching membership automatically.

```http
POST /v1/auth/login
Host: acme.taskio.digital
{ "email": "...", "password": "..." }
```

If the user is not a member of `acme`, login returns 401 (same as wrong password).

---

## MFA with multi-org

After `mfa_required`, complete MFA with optional org hints (same rules as password login):

```http
POST /v1/auth/mfa/challenge
{
  "mfa_token": "...",
  "code": "123456",
  "orgId": "...",           // optional
  "workspaceSlug": "acme"   // optional — from subdomain
}
```

---

## In-app org switcher

Authenticated user (any org) can list memberships and switch:

```http
GET /v1/auth/memberships
Authorization: Bearer <access_token>
```

```http
POST /v1/auth/switch-org
Authorization: Bearer <access_token>
{
  "orgId": "...",
  "refresh_token": "..."   // optional — revokes current session when switching
}
```

Response matches login success: new `access_token`, `refresh_token`, `workspaceUrl`, `orgId`, `slug`, `role`.

**Frontend:** redirect browser to `workspaceUrl`, clear React Query cache, re-decode JWT.

---

## Frontend checklist

| Task | Detail |
|------|--------|
| Central login app | Host at `login.taskio.digital`; handle `org_selection_required` |
| Org picker UI | Cards from `memberships[]`; call `login/select-org` |
| Post-login redirect | `window.location.href = data.workspaceUrl` |
| Workspace login | On `{slug}.taskio.digital`, omit `orgId` — slug from host |
| Org switcher | Shell menu → `GET memberships` → `POST switch-org` → redirect |
| Auth store | Stop assuming one org per email; store `slug` + `workspaceUrl` |
| Invite to 2nd org | Same email accepts invite → links `auth_user_id`; no duplicate password |

---

## Invites across orgs

When `john@example.com` already has an account in Org A and is invited to Org B:

1. `POST /v1/auth/invite/accept` creates/links a **new** `users` row with the same `auth_user_id`.
2. Login at `login.taskio.digital` shows both orgs in the picker.
3. Each membership has its own role and seat count in that org's billing.
