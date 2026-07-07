# compliance-svc — API Reference

Gateway paths: **`/v1/compliance`**, **`/v1/enterprise`**, **`/v1/scim/v2`**, **`/v1/platform/compliance`**
Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

---

## GDPR — `/v1/compliance`  · `org_admin`

### POST `/compliance/gdpr/export`
| **Body** | None |
| **Response `data`** | `{ jobId, status: 'queued'|'processing'|'ready'|'failed', message }` |
| **Frontend** | Wait for email with download link |

### POST `/compliance/gdpr/delete`
| **Body** | `{ confirm: true }` — must be exactly `true` |
| **Response `data`** | `{ status: 'pending_approval', message }` |
| **Note** | Blocked when `legal_hold` active; requires operator approval |

---

## Enterprise — `/v1/enterprise`  · `org_admin`

### GET `/enterprise/sso/config`
| **Response `data`** | `{ enabled: boolean, message }` |

### GET `/enterprise/custom-domain`
| **Response `data`** | `{ customDomain: string|null, status: 'not_configured'|'pending_dns'|'active' }` |

---

## SCIM 2.0 — `/v1/scim/v2`

**Auth:** SCIM bearer token (org-scoped, issued to IdP). Standard SCIM payloads, **not** the app envelope.

| Method | Path | Body | Purpose |
|--------|------|------|---------|
| GET | `/scim/v2/Users` | — (`?filter=`, `?startIndex=`, `?count=`) | List users |
| POST | `/scim/v2/Users` | SCIM User | Provision user |
| PUT | `/scim/v2/Users/:id` | SCIM User | Replace user |
| GET | `/scim/v2/Groups` | — | List groups |
| POST | `/scim/v2/Groups` | SCIM Group | Create group |
| PUT | `/scim/v2/Groups/:id` | SCIM Group | Replace group |
| PATCH | `/scim/v2/Groups/:id` | `{ Operations: [{ op, path?, value? }] }` | Patch members |

Responses follow SCIM schema (`{ schemas, id, ... }`), not `{ success, data }`.

---

## Platform (operator) — `/v1/platform/compliance`

### POST `/platform/compliance/deletion-requests/:jobId/approve`  · `platform_admin`
| **Body** | None |
| **Response `data`** | `{ status, message }` — starts delete saga |

Full details: [platform-admin-api.md](./platform-admin-api.md#compliance--v1platformcompliance).

---

## Frontend

- [../apps/compliance-svc/customer-portal.md](../apps/compliance-svc/customer-portal.md)
- [../apps/compliance-svc/platform-admin-portal.md](../apps/compliance-svc/platform-admin-portal.md)
- SCIM token issuance: [auth-svc.md](./auth-svc.md)
