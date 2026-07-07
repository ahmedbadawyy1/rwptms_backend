# auth-svc — Customer SaaS Portal

**Backend service:** `auth-svc`  
**Gateway prefix:** `/v1/auth`, `/v1/enterprise`, `/v1/oauth`, `/v1/integrations`  
**Portal:** Customer workspace only

Handles workspace identity: login, register, MFA, sessions, invites, SSO, API keys, OAuth apps.

---

## 1. Roles & access

| Feature | employee | manager | org_admin |
|---------|:--------:|:-------:|:---------:|
| Login / logout | ✓ | ✓ | ✓ |
| Profile password change | ✓ | ✓ | ✓ |
| MFA setup | ✓ | ✓ | ✓ |
| Session management | ✓ | ✓ | ✓ |
| SSO / API keys / OAuth apps | — | — | ✓ |

Entitlements: `security.mfa`, `security.sso`, `integrations.webhooks`

---

## 2. Pages to build

| Route | Description |
|-------|-------------|
| `/login` | Email/password; handle MFA branch |
| `/signup` | Self-serve `POST /auth/register` |
| `/forgot-password` | Email form |
| `/reset-password?token=` | New password form |
| `/invite/accept?token=` | Set password for invited user |
| `/employee/settings/security` | MFA, active sessions |
| `/admin/settings/security` | SSO, API keys, OAuth clients (org_admin) |

Central login host `login.taskio.digital` for multi-org — see [api/36-multi-org-login.md](../../../api/36-multi-org-login.md).

---

## 3. API reference

### Core auth (`/v1/auth`)

| Method | Path | Auth | Body / notes |
|--------|------|------|--------------|
| POST | `/auth/register` | Public | `orgName`, `email`, `password`, `firstName`, `lastName`, `timezone` |
| POST | `/auth/login` | Public | `email`, `password` → tokens or `mfa_required` |
| POST | `/auth/login/select-org` | Public | `login_session`, `orgId` |
| GET | `/auth/memberships` | JWT | Org switcher list |
| POST | `/auth/switch-org` | JWT | `orgId`, `refresh_token` |
| POST | `/auth/refresh` | Refresh | `refresh_token` |
| POST | `/auth/logout` | JWT | Invalidate session |
| GET | `/auth/sessions` | JWT | Active sessions table |
| POST | `/auth/sessions/revoke-others` | JWT | Security action |
| DELETE | `/auth/sessions/:sessionId` | JWT | Revoke one |
| POST | `/auth/forgot-password` | Public | `email` |
| POST | `/auth/reset-password` | Public | `token`, `password` |
| POST | `/auth/invite/accept` | Public | `token`, `password`, name fields |
| POST | `/auth/mfa/setup` | JWT | Returns QR secret |
| POST | `/auth/mfa/verify` | JWT | Confirm TOTP |
| POST | `/auth/mfa/disable` | JWT | Password confirm |
| POST | `/auth/mfa/challenge` | MFA token | Complete login step 2 |
| POST | `/auth/mfa/send-otp` | MFA token | SMS/email OTP |
| GET | `/auth/sso/:orgSlug/login` | Public | Redirect to IdP |
| POST | `/auth/sso/callback` | Public | OIDC callback |
| POST | `/auth/sso/saml/acs` | Public | SAML ACS (form post) |

### Enterprise (`/v1/enterprise`) — org_admin

| Method | Path | Purpose |
|--------|------|---------|
| GET/PATCH | `/enterprise/sso` | SAML/OIDC config |
| GET/POST/DELETE | `/enterprise/api-keys` | Org API keys |

### Integrations (`/v1/integrations`, `/v1/oauth`)

| Method | Path | Purpose |
|--------|------|---------|
| GET/POST/PATCH/DELETE | `/integrations/oauth/clients` | OAuth2 client apps |

---

## 4. Login flow (implementation)

```mermaid
sequenceDiagram
  participant UI as Login Page
  participant API as Gateway
  UI->>API: POST /auth/login
  alt MFA required
    API-->>UI: mfa_required + mfa_token
    UI->>API: POST /auth/mfa/challenge
  end
  alt Single org
    API-->>UI: access_token, workspaceUrl
    UI->>UI: redirect to workspaceUrl
  else Multiple orgs
    API-->>UI: login_session + orgs[]
    UI->>API: POST /auth/login/select-org
    API-->>UI: tokens + workspaceUrl
  end
```

### Token storage

```typescript
interface Session {
  accessToken: string;
  refreshToken: string;
  workspaceUrl: string;
  orgId: string;
  role: 'employee' | 'manager' | 'org_admin';
}
```

Decode JWT for `entitlements`, `orgPlan`, `subscriptionStatus` — refresh after billing changes.

---

## 5. UI components

| Component | Behavior |
|-----------|----------|
| `LoginForm` | Email/password validation, loading state |
| `OrgPicker` | Cards per org with logo, name, role |
| `MfaChallenge` | 6-digit TOTP input |
| `SessionList` | Device, IP, last active, revoke button |
| `ApiKeyTable` | Create (show secret once), revoke |
| `SsoConfigForm` | IdP metadata URL, entity ID, certificates |

---

## 6. Post-login routing

```typescript
function routeAfterLogin(role: string) {
  return role === 'employee' ? '/employee/dashboard' : '/admin/dashboard';
}
```

---

## 7. Errors

| `code` | UI |
|--------|-----|
| `INVALID_CREDENTIALS` | Inline form error |
| `MFA_REQUIRED` | Navigate to MFA step |
| `ACCOUNT_SUSPENDED` | Full-page blocked message |
| `ORG_INACTIVE` | Contact support |

---

## 8. Checklist

- [ ] Login + refresh + logout
- [ ] Multi-org picker
- [ ] Register → redirect to `workspaceUrl`
- [ ] Invite accept flow
- [ ] MFA setup in settings
- [ ] Org switcher (`memberships` + `switch-org`)
- [ ] API keys CRUD (org_admin)
- [ ] SSO config (org_admin, entitlement)

**Deep dive:** [api/01-auth.md](../../../api/01-auth.md) · [FRONTEND_AUTH_SESSIONS.md](../../../FRONTEND_AUTH_SESSIONS.md)
