# meeting-svc — Platform Admin Portal

## Applicability

Meetings are tenant-scoped. Platform admin does **not** host meeting UI — configure **plan entitlements** and **per-tenant overrides**.

---

## Feature overrides

**API:** `POST/GET/DELETE /v1/platform/tenants/:orgId/feature-overrides`  
**UI:** Tenant detail → Overrides tab

### Meet-related keys

| Feature key | When disabled |
|-------------|----------------|
| `collab.meetings` | No hub, schedule, instant, or join |
| `collab.meetings.chat` | No in-meeting chat |
| `collab.meetings.recording` | No cloud recording |
| `collab.meetings.recording.local` | No local recording audit |
| `collab.meetings.attachments` | No file share |
| `collab.meetings.whiteboard` | No whiteboard |
| `collab.meetings.livedoc` | No live notes |
| `collab.meetings.reactions` | No reactions analytics path |

Guests inherit the **host organization** plan at join time.

### Meet hub impact

- Disable `collab.meetings` → hide Meet hub and all meeting routes in customer portal.
- Disable sub-features → hide toolbar items; public guest collab routes return `FEATURE_NOT_AVAILABLE`.

Org admins can further restrict within plan via `/v1/admin/meet/policy` — see [meet-org-admin-settings.md](./meet-org-admin-settings.md).

---

## Customer portal handoff

- Hub + guest flows: [meet-hub-frontend.md](./meet-hub-frontend.md)
- Room collab: [meeting-room-collab-ui.md](./meeting-room-collab-ui.md)
