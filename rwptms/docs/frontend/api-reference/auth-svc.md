# auth-svc — API Reference

Gateway paths: **`/v1/auth`**, **`/v1/oauth`**, **`/v1/integrations`**
Token fields: **snake_case** (`access_token`, `refresh_token`)
Envelope & errors: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/01-auth.md](../../api/01-auth.md) · [multi-org](../../api/36-multi-org-login.md)

---

## Authentication — `/v1/auth`

### POST `/auth/register`
| | |
|---|---|
| **Auth** | None |
| **Body** | `{ orgName, email, password, firstName, lastName, timezone? }` |
| **Response `data`** | `{ orgId, user, organization }` |

### POST `/auth/login`
| | |
|---|---|
| **Auth** | None |
| **Body** | `{ email, password, orgId?, workspaceSlug?, device_info? }` |
| **Response `data`** | One of three outcomes below |
| **Errors** | `UNAUTHORIZED`, `FORBIDDEN` (suspended), `NO_ORG_ACCESS`, 429 |

**A — success:**
```typescript
{ access_token, refresh_token, expires_in?, orgId, slug,
  role: 'org_admin'|'manager'|'employee', workspaceUrl }
```
**B — MFA:** `{ status: 'mfa_required', mfa_token }`
**C — org picker:**
```typescript
{ status: 'org_selection_required', login_session,
  memberships: Array<{ orgId, orgName, slug, role, workspaceUrl }> }
```

### POST `/auth/login/select-org`
| **Body** | `{ login_session, orgId }` |
| **Response `data`** | Login success shape |

### POST `/auth/refresh`
| **Body** | `{ refresh_token }` |
| **Response `data`** | `{ access_token, refresh_token, expires_in? }` |

### POST `/auth/logout`
| **Auth** | Bearer |
| **Body** | `{ refresh_token? }` |
| **Response `data`** | `{ message }` |

### GET `/auth/memberships`
| **Auth** | Bearer |
| **Response `data`** | `{ memberships: Membership[] }` |

### POST `/auth/switch-org`
| **Auth** | Bearer |
| **Body** | `{ orgId }` |
| **Response `data`** | New token pair + org context |

### POST `/auth/change-password`
| **Auth** | Bearer |
| **Body** | `{ currentPassword, newPassword }` |
| **Response `data`** | `{ message }` |

### MFA
| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/auth/mfa/setup` | — | `{ secret, qrCodeUrl, backupCodes? }` |
| POST | `/auth/mfa/verify` | `{ mfa_token, code }` | Login success shape |
| POST | `/auth/mfa/enable` | `{ code }` | `{ enabled: true }` |
| POST | `/auth/mfa/disable` | `{ password, code? }` | `{ enabled: false }` |

### Password reset & invites
| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/auth/forgot-password` | `{ email }` | `{ message }` |
| POST | `/auth/reset-password` | `{ token, password }` | `{ message }` |
| GET | `/auth/invite/:token` | — | `{ orgName, email, expiresAt }` |
| POST | `/auth/invite/:token/accept` | `{ password, firstName?, lastName? }` | Login success shape |

---

## Enterprise integrations — `/v1/integrations`

**Auth:** Bearer · `org_admin`

### POST `/integrations/api-keys`
| **Body** | `{ name, scopes?, expiresAt? }` |
| **Response `data`** | `{ id, name, key }` — **secret shown once** |

### GET `/integrations/api-keys`
| **Response `data`** | `ApiKey[]` (no secret) — `{ id, name, scopes, lastUsedAt?, createdAt }` |

### DELETE `/integrations/api-keys/:id`
| **Response `data`** | `{ deleted: true }` |

### POST `/integrations/oauth/clients`
Alias of `POST /v1/oauth/clients`.

---

## OAuth2 provider — `/v1/oauth`

### POST `/oauth/clients`
| **Auth** | Bearer · `org_admin` |
| **Body** | `{ name, redirectUris: string[], scopes? }` |
| **Response `data`** | `{ client_id, client_secret }` — **secret shown once** |

### GET `/oauth/authorize`
| **Auth** | Bearer (user consent) |
| **Query** | `client_id`, `redirect_uri`, `response_type=code`, `code_challenge`, `code_challenge_method=S256`, `scope?`, `state?` |
| **Response** | 302 redirect to `redirect_uri?code=...&state=...` |

### POST `/oauth/token`
| **Auth** | None |
| **Body** | `{ grant_type: 'authorization_code', code, redirect_uri, client_id, code_verifier }` |
| **Response `data`** | `{ access_token, token_type, expires_in, scope }` |

---

## Frontend

- Portal auth: [../apps/auth-svc/customer-portal.md](../apps/auth-svc/customer-portal.md)
- SCIM provisioning (enterprise) lives in [compliance-svc.md](./compliance-svc.md)
