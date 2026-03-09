# Super Admin API — Request & Response Models

Base path: **`/v1/super-admin`**. **Auth:** Bearer required. **Role:** super_admin only.

---

## GET /v1/super-admin/orgs

**Query:** `page?`, `limit?`

**Response:** `IApiResponse<{ data: Organization[]; total: number; page: number; limit: number }>`

---

## PATCH /v1/super-admin/orgs/:orgId/plan

**Request body:** `UpdateOrgPlanRequest`

```ts
{ plan?: string; maxUsers?: number }
```

**Response:** `IApiResponse<Organization>`

---

## GET /v1/super-admin/stats

**Response:** `IApiResponse<SystemStats>`

```ts
{
  totalOrgs: number;
  totalUsers: number;
  activeSessionsNow: number;
  uptime: number;  // seconds
}
```

---

## POST /v1/super-admin/agent-versions

**Request body:** `PublishAgentVersionRequest`

```ts
{ version: string; releaseNotes?: string }
```

**Response:** `IApiResponse<AgentVersion>`  
e.g. `{ id, version, platform, releaseNotes, downloadUrl, checksum, isMandatory, releasedAt }`
