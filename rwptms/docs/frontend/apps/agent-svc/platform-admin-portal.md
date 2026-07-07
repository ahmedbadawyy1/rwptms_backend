# agent-svc — Company Admin Portal (Detailed Spec)

**Epic:** E7 Operations  
**User story:** PA-E7-01  
**Phase:** 3–4

---

## 1. Overview

Publish **desktop agent installer versions** for all tenants. Customers download from workspace portal.

---

## 2. Page

**Route:** `/operations/agent`  
**Role:** `platform_admin`

---

## 3. API

```http
POST /v1/platform/agent-versions
```

### Body

```typescript
interface PublishAgentVersionRequest {
  version: string;        // semver e.g. "2.4.1"
  platform: 'windows' | 'macos' | 'linux';
  downloadUrl: string;    // HTTPS URL to installer
  releaseNotes?: string;
  mandatory?: boolean;    // force upgrade on next check
}
```

---

## 4. UI

### Publish form

| Field | Control |
|-------|---------|
| Version | text, semver validation |
| Platform | select |
| Download URL | url input |
| Release notes | markdown textarea |
| Mandatory update | checkbox |

### Danger zone

Red border section. Confirmation: "Publish agent {version} for {platform} to all organizations?"

### History (optional)

If backend adds `GET /agent-versions`, show table of past releases.

---

## 5. Customer impact

After publish, customer portal `GET /v1/agent/download` serves latest version for that platform.

See [customer-portal.md](./customer-portal.md).

---

## 6. Feature override

Disable agent for tenant: override `monitor.agent` on tenant detail.

---

## 7. Checklist

- [ ] Operations nav section (admin only)
- [ ] Publish form + confirmation
- [ ] Success/error toasts
- [ ] Validate semver + HTTPS URL
