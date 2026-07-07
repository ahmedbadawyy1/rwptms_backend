# meeting-svc — Customer SaaS Portal

**Gateway:** `/v1/meetings`, `/v1/public/meetings`  
**Entitlement:** `collab.meetings`

---

## 1. Pages

| Route | Auth |
|-------|------|
| `/employee/meetings` | JWT |
| `/meetings/:id/room` | JWT |
| `/join/:code` | Public guest |

---

## 2. APIs

| Method | Path |
|--------|------|
| GET/POST | `/meetings` |
| GET/PATCH/DELETE | `/meetings/:id` |
| POST | `/meetings/:id/join` |
| GET | `/public/meetings/:code` |

---

## 3. UI

- **List view:** upcoming / past tabs, calendar optional
- **Schedule modal:** title, time, participants multi-select
- **Room:** video tiles, screen share, leave button
- **Guest page:** name input → join without account

---

## 4. Task linking

If task detail includes `meetingId` or recording URL, show "Linked meeting" card with join link.

---

## 5. Checklist

- [ ] Meetings list + schedule
- [ ] Video room component
- [ ] Guest join flow
- [ ] Entitlement gate

**Deep dive:** [api/31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md)
