# Admin API — Request & Response Models

Base path: **`/v1/admin`**. **Auth:** Bearer required. **Roles:** org_admin for all.

---

## GET /v1/admin/policy

**Response:** `IApiResponse<MonitoringPolicy>`  
e.g. `{ id, organizationId, screenshotsEnabled, screenshotIntervalMins, screenshotRetentionDays, idleThresholdMins, trackWindowTitles, employeesCanViewOwn, policyVersion, ... }`

---

## PATCH /v1/admin/policy

**Request body:** `UpdatePolicyRequest`

```ts
{
  screenshotsEnabled?: boolean;
  intervalMins?: number;       // 1-60
  retentionDays?: number;     // 7-365
  idleThresholdMins?: number; // 1-30
  trackWindowTitles?: boolean;
  employeesCanViewOwn?: boolean;
}
```

**Response:** `IApiResponse<MonitoringPolicy>`

---

## GET /v1/admin/policy/acknowledgements

**Query:** `page?`, `limit?`

**Response:** `IApiResponse<{ data: PolicyAcknowledgement[]; total; page; limit }>`  
PolicyAcknowledgement: `{ id, userId, organizationId, policyVersion, acknowledgedAt, ipAddress }`

---

## GET /v1/admin/audit-logs

**Query:** `page?`, `limit?`, `startDate?`, `endDate?`, `filterUserId?`, `action?`, `resourceType?`

**Response:** `IApiResponse<{ data: AuditLog[]; total: number }>`  
AuditLog: `{ id, organizationId, userId, action, resourceType, resourceId, oldValues, newValues, ipAddress, performedAt }` (sensitive fields redacted).

---

## GET /v1/admin/audit-logs/:id

**Response:** `IApiResponse<AuditLog>`

---

## GET /v1/admin/agents

**Response:** `IApiResponse<AgentInstallation[]>`  
e.g. `[{ id, userId, organizationId, platform, agentVersion, hostname, firstSeenAt, lastSeenAt, isActive }, ...]`

---

## POST /v1/admin/agents/:id/deregister

**Request body:** none.

**Response:** `IApiResponse<{ success: boolean }>`
