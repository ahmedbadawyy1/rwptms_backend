# admin-svc — Flutter Mobile Integration

**Status:** Limited — manager audit views only; full admin portal is web.

**Gateway prefix:** `/v1/admin`  
**Auth:** Bearer JWT, `manager` or `org_admin` roles

---

## Mobile scope

| Feature | Mobile | Web |
|---------|--------|-----|
| Audit log viewer | Optional (manager) | Full |
| Monitoring policies | No | Yes |
| Org-wide settings | No | Yes |
| Live team dashboard | Simplified widget | Full |

---

## Optional screen: Audit log (manager+)

### GET `/admin/audit-logs`

**Query:** `page`, `limit`, `action?`, `userId?`, `startDate?`, `endDate?`

**Response:**

```json
{
  "success": true,
  "data": [
    {
      "id": "log-uuid",
      "organizationId": "org-uuid",
      "actorUserId": "user-uuid",
      "action": "user.invited",
      "resourceType": "user",
      "resourceId": "target-uuid",
      "payload": {},
      "ipAddress": "192.168.1.1",
      "createdAt": "2026-07-09T10:00:00.000Z"
    }
  ],
  "meta": { "page": 1, "limit": 25, "total": 100 }
}
```

### Dart model

```dart
@JsonSerializable()
class AuditLogEntry {
  final String id;
  final String actorUserId;
  final String action;
  final String? resourceType;
  final String? resourceId;
  final Map<String, dynamic>? payload;
  final String createdAt;

  AuditLogEntry({
    required this.id,
    required this.actorUserId,
    required this.action,
    this.resourceType,
    this.resourceId,
    this.payload,
    required this.createdAt,
  });

  factory AuditLogEntry.fromJson(Map<String, dynamic> json) =>
      _$AuditLogEntryFromJson(json);
}
```

### UI

Simple paginated list in **Settings → Audit** (org_admin only). Not required for MVP mobile.

---

## Live team status

Managers can use:

- `GET /time/active-checkins` — who is checked in now
- `GET /activity/:userId/today` — employee activity (from report-svc doc)

Full admin portal: [../../frontend/apps/admin-svc/customer-portal.md](../../frontend/apps/admin-svc/customer-portal.md)
