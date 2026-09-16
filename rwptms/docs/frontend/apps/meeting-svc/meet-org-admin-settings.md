# Taskio Meet — Org admin settings (customer portal)

**Audience:** `org_admin` only  
**Route:** `/admin/settings/meet` (suggested)  
**API:** `/v1/admin/meet/policy`

Platform admins control **plan entitlements** via feature overrides — see [platform-admin-portal.md](./platform-admin-portal.md).

---

## 1. APIs

| Method | Path | Description |
|--------|------|-------------|
| GET | `/v1/admin/meet/policy` | Stored policy + `effectivePolicy` (policy ∩ plan) |
| PATCH | `/v1/admin/meet/policy` | Update org toggles |

Requires JWT `role: org_admin` and entitlement `collab.meetings`.

### PATCH body (all optional)

| Field | Default | Meaning |
|-------|---------|---------|
| `meetEnabled` | `true` | Master switch — blocks create/join for members |
| `allowInstantMeetings` | `true` | Lock/open instant meet |
| `allowPublicGuestJoin` | `true` | Lock/open guest link/code |
| `allowOpenLinksWithoutPasscode` | `true` | When `false`, new meetings require passcode |
| `defaultPasscodeEnabled` | `false` | Default for new meetings |
| `defaultWaitingRoomEnabled` | `false` | Default for scheduled (instant defaults waiting room on) |
| `allowGuestChat` | `true` | Requires plan `collab.meetings.chat` |
| `allowGuestAttachments` | `true` | Requires plan attachments |
| `allowCloudRecording` | `true` | Requires plan recording |
| `allowWhiteboard` | `true` | Requires plan whiteboard |
| `allowLiveNotes` | `true` | Requires plan livedoc |
| `maxConcurrentLiveMeetings` | `null` | Cap simultaneous `live` meetings |

### Response shape

```json
{
  "policy": { "...raw stored fields..." },
  "effectivePolicy": {
    "meetEnabled": { "enabled": true, "lockedByPlan": false, "lockedByOrg": false },
    "allowInstantMeetings": { "enabled": true, "lockedByPlan": false, "lockedByOrg": false }
  }
}
```

Use `effectivePolicy.*.enabled` for UI toggles. When `lockedByPlan: true`, show “Upgrade plan” and disable control.

---

## 2. UI spec

```
Organization → Settings → Meet

[ Master: Meetings enabled ]  (meetEnabled)

Access
  [ ] Allow instant meetings
  [ ] Allow public guest join (link / code)
  [ ] Allow open links without passcode

Defaults for new meetings
  [ ] Require passcode by default
  [ ] Waiting room by default (scheduled)

In-meeting (guest capabilities)
  [ ] Guest chat
  [ ] Guest file sharing
  [ ] Cloud recording (hosts)
  [ ] Whiteboard
  [ ] Live notes

Limits
  Max concurrent live meetings: [ ____ ] (empty = unlimited)
```

Save → `PATCH /v1/admin/meet/policy`.

---

## 3. Error codes (member/guest UX)

| Code | When |
|------|------|
| `MEET_ORG_DISABLED` | `meetEnabled` off |
| `MEET_POLICY_LOCKED` | Specific org policy blocked action |
| `FEATURE_NOT_AVAILABLE` | Plan lacks entitlement |

Public preview includes `guestJoinAllowed` for guest lobby messaging.
