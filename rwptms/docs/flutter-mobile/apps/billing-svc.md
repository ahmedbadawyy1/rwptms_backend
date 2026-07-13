# billing-svc — Flutter Mobile Integration

**Status:** Limited mobile surface — read-only plan info for org admins.

**Gateway prefix:** `/v1/billing`  
**Auth:** Bearer JWT, typically `org_admin` role

---

## Mobile scope

Most billing operations (checkout, payment methods, invoices) are **web-only** for security and Stripe UI requirements. On mobile, expose only:

| Screen | Purpose |
|--------|---------|
| `PlanInfoCard` | Show current plan name from `GET /auth/me` → `organization.plan` |
| `UpgradePrompt` | When API returns `403 FEATURE_NOT_AVAILABLE` with `upgradeUrl` |
| `BillingSettingsLink` | Open web billing portal in external browser |

---

## Optional API (org_admin)

### GET `/billing/subscription`

**Response (typical):**

```json
{
  "success": true,
  "data": {
    "planId": "professional",
    "planName": "Professional",
    "status": "active",
    "currentPeriodEnd": "2026-08-01T00:00:00.000Z",
    "seatsUsed": 12,
    "seatsLimit": 50
  }
}
```

### GET `/billing/usage`

Quota meters for entitlements (optional admin dashboard widget).

---

## Flutter model

```dart
@JsonSerializable()
class SubscriptionInfo {
  final String planId;
  final String planName;
  final String status;
  final String? currentPeriodEnd;
  final int? seatsUsed;
  final int? seatsLimit;

  SubscriptionInfo({
    required this.planId,
    required this.planName,
    required this.status,
    this.currentPeriodEnd,
    this.seatsUsed,
    this.seatsLimit,
  });

  factory SubscriptionInfo.fromJson(Map<String, dynamic> json) =>
      _$SubscriptionInfoFromJson(json);
}
```

---

## UI widget

```dart
// Show in Settings for org_admin only
ListTile(
  leading: Icon(Icons.workspace_premium),
  title: Text('Plan: ${org.plan}'),
  subtitle: Text('Manage billing on web'),
  trailing: Icon(Icons.open_in_new),
  onTap: () => launchUrl(Uri.parse('$workspaceUrl/settings/billing')),
)
```

---

## Error handling

| Code | Mobile action |
|------|---------------|
| `SEAT_LIMIT_REACHED` | Show upgrade dialog on invite |
| `SUBSCRIPTION_INACTIVE` | Block app, show billing contact |
| `SUBSCRIPTION_READ_ONLY` | Read-only mode banner |

Full billing API: [../../api/38-usage-quotas-support-billing.md](../../api/38-usage-quotas-support-billing.md)
