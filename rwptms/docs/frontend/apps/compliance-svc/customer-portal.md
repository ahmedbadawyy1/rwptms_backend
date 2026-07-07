# compliance-svc — Customer SaaS Portal

**Gateway:** `/v1/compliance`, `/v1/enterprise`  
**Role:** `org_admin` for GDPR actions

---

## 1. Pages

| Route | Description |
|-------|-------------|
| `/admin/settings/compliance` | Export + delete requests |
| `/admin/settings/compliance/exports` | Download history |
| `/admin/settings/security/scim` | SCIM endpoint + token for IdP |

SCIM (`/v1/scim/v2/*`) is **server-to-server** — show config panel only, no SCIM UI.

---

## 2. APIs

| Method | Path |
|--------|------|
| POST | `/compliance/export` |
| GET | `/compliance/export/:jobId` |
| GET | `/compliance/exports` |
| POST | `/compliance/delete` |
| GET | `/compliance/delete/:jobId` |

---

## 3. GDPR export UX

1. Button "Export organization data"
2. `POST /compliance/export` → job ID
3. Poll status every 5s
4. `completed` → download zip button (presigned S3 URL)
5. Show expiry time on link

---

## 4. Delete UX

- Multi-step wizard
- Type org name to confirm
- Warning: irreversible, all services anonymized/deleted
- Show saga progress if API returns stages

---

## 5. SCIM settings panel

Display for IdP admin:
- SCIM base URL: `https://api.taskio.digital/v1/scim/v2`
- Bearer token: generate/regenerate button
- Docs link to Okta/Azure setup

---

## 6. Checklist

- [ ] Export request + progress + download
- [ ] Delete request with confirmations
- [ ] SCIM token management UI
- [ ] org_admin guard on all routes

**Deep dive:** [compliance/data-deletion-matrix.md](../../../compliance/data-deletion-matrix.md)
