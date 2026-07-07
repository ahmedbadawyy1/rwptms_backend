# agent-svc — Customer SaaS Portal

**Gateway:** `/v1/agent`, `/v1/activity`, `/v1/app-classifications`  
**Entitlement:** `monitor.agent`

---

## 1. Roles

| Page | employee | manager | org_admin |
|------|:--------:|:-------:|:---------:|
| Download agent | ✓ | ✓ | ✓ |
| My activity | ✓ (own) | ✓ | ✓ |
| Team live monitor | — | ✓ | ✓ |
| Installations list | — | ✓ | ✓ |
| App classifications | — | — | ✓ |

---

## 2. Pages

| Route | APIs |
|-------|------|
| `/employee/settings/agent` | `GET /agent/download` |
| `/employee/activity` | `GET /activity/users/:myId` |
| `/admin/monitoring/live` | `GET /activity/live` |
| `/admin/monitoring/installations` | `GET /agent/installations` |
| `/admin/monitoring/activity/:userId` | activity timeline |
| `/admin/settings/classifications` | `GET/POST /app-classifications` |

---

## 3. API reference

| Method | Path | Role |
|--------|------|------|
| GET | `/agent/download` | all |
| GET | `/agent/installations` | manager+ |
| GET | `/activity/live` | manager+ |
| GET | `/activity/users/:userId` | self or manager+ |
| GET | `/activity/summary` | manager+ |
| GET/POST/PATCH/DELETE | `/app-classifications` | org_admin |

---

## 4. Agent download page

- OS tabs (Windows, macOS, Linux)
- Download button → presigned URL or direct binary
- Install instructions + "Enter org code" if required
- Show installation status after agent registers

---

## 5. Live dashboard (manager)

Grid of online users with:
- Current app / window (from live feed)
- Last heartbeat
- Productivity score color

Poll `GET /activity/live` every 30s or use WebSocket if available.

---

## 6. Checklist

- [ ] Agent download page with entitlement gate
- [ ] Live team grid (manager+)
- [ ] Per-user activity timeline
- [ ] Installations status table
- [ ] App classification rules (org_admin)

**Deep dive:** [api/06-agent.md](../../../api/06-agent.md) · [api/16-activity-monitor-frontend.md](../../../api/16-activity-monitor-frontend.md)
