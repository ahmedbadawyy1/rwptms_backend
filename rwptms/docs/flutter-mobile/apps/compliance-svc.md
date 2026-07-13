# compliance-svc — Flutter Mobile Integration

**Status:** Limited — GDPR data export and account deletion in Settings.

**Gateway prefix:** `/v1/compliance`, `/v1/enterprise`  
**Auth:** Bearer JWT

---

## Mobile screens

| Screen | Route | APIs |
|--------|-------|------|
| `PrivacySettingsScreen` | `/settings/privacy` | export + delete requests |
| `DataExportStatusTile` | in privacy | `GET /compliance/export-requests` |

---

## Endpoints

### POST `/compliance/export-request`

Request a copy of user data (GDPR).

**Request:**

```json
{ "format": "json" }
```

**Response:**

```json
{
  "success": true,
  "data": {
    "id": "export-uuid",
    "status": "pending",
    "requestedAt": "2026-07-09T10:00:00.000Z"
  }
}
```

### GET `/compliance/export-requests`

List user's export requests and download links when ready.

### POST `/compliance/delete-request`

Request account/data deletion (may require org_admin approval).

---

## Dart models

```dart
enum ExportStatus { pending, processing, completed, failed }

@JsonSerializable()
class DataExportRequest {
  final String id;
  final String status;
  final String? downloadUrl;
  final String requestedAt;
  final String? completedAt;

  DataExportRequest({
    required this.id,
    required this.status,
    this.downloadUrl,
    required this.requestedAt,
    this.completedAt,
  });

  factory DataExportRequest.fromJson(Map<String, dynamic> json) =>
      _$DataExportRequestFromJson(json);
}
```

---

## UI widgets

```
┌─────────────────────────────────────┐
│ Privacy & Data                      │
├─────────────────────────────────────┤
│ Export my data                      │
│ Download a copy of your data        │
│                          [ Request ]│
├─────────────────────────────────────┤
│ Delete account                      │
│ Permanently remove your data        │
│                          [ Request ]│
└─────────────────────────────────────┘
```

- Show confirmation dialogs with legal text
- Poll export status or notify via `notification:new` when `report_ready`
- Open `downloadUrl` in browser when export completes

---

## Enterprise SSO

SSO login is handled in [auth-svc.md](./auth-svc.md) (`GET /auth/sso/:orgSlug/login`). Compliance enterprise routes are web-admin only.

Full compliance API: [../../api/](../../api/) compliance sections.
