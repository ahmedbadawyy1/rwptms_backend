# Customer Workspace Portal — Frontend Integration Guide

Complete handoff for building the **SaaS user portal** at `https://{slug}.taskio.digital`.

**Audience:** Senior frontend engineers  
**API base:** `https://api.taskio.digital/v1`  
**Not for:** Taskio internal staff — see [02-TASKIO-PLATFORM-ADMIN-PORTAL.md](./02-TASKIO-PLATFORM-ADMIN-PORTAL.md)

---

## 1. Application shell

### Recommended route map

```
/                          → redirect by role
/login                     → auth (or redirect to login.taskio.digital)
/pricing                   → public plans
/signup                    → register + trial
/invite/accept             → invite token flow

/employee/*                → employee role
  /dashboard
  /tasks
  /tasks/:id
  /time
  /reports/my
  /meetings
  /channels
  /notion
  /notifications
  /settings/profile

/admin/*                   → manager + org_admin
  /dashboard
  /users
  /teams
  /projects
  /reports
  /monitoring
  /time/approvals
  /settings
  /settings/billing        → org_admin only
  /settings/security       → org_admin (SSO, API keys, SCIM)
  /settings/compliance     → org_admin (GDPR)
  /support
```

### Post-login routing

```typescript
function routeAfterLogin(role: string) {
  if (role === 'employee') return '/employee/dashboard';
  return '/admin/dashboard';
}
```

---

## 2. Environment

| Variable | Example |
|----------|---------|
| `VITE_API_BASE_URL` | `https://api.taskio.digital/v1` |
| `VITE_RWPTMS_WS_URL` | `wss://ws.taskio.digital` |
| `VITE_PUBLIC_APP_URL` | `https://taskio.digital` |

Do **not** set platform API URLs in this app.

---

## 3. Authentication module

| Action | Method | Path | Notes |
|--------|--------|------|-------|
| Register (trial) | POST | `/auth/register` | Returns `workspaceUrl` — redirect browser |
| Login | POST | `/auth/login` | May return MFA challenge |
| Select org | POST | `/auth/login/select-org` | Multi-org picker |
| Refresh | POST | `/auth/refresh` | After billing change |
| Logout | POST | `/auth/logout` | Clear local session |
| Memberships | GET | `/auth/memberships` | Org switcher |
| Switch org | POST | `/auth/switch-org` | New tokens |
| MFA setup/verify | POST | `/auth/mfa/*` | Entitlement: `security.mfa` |
| SSO login | GET | `/auth/sso/:orgSlug/login` | Enterprise |
| Accept invite | POST | `/auth/invite/accept` | Onboarding |

**Deep dive:** [api/01-auth.md](../api/01-auth.md) · [api/36-multi-org-login.md](../api/36-multi-org-login.md) · [apps/auth-svc/customer-portal.md](./apps/auth-svc/customer-portal.md)

---

## 4. Feature modules → services

### 4.1 People & teams (`user-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| User directory | `GET /users`, `GET /users/:id` | manager+ |
| Invite user | `POST /users/invite` | manager+ |
| Resend / cancel invite | `POST /users/:id/invite-resend`, `DELETE /users/:id/pending-invite` | manager+ |
| Teams CRUD | `GET/POST/PATCH/DELETE /teams` | manager+ |
| Profile settings | `GET/PATCH /users/me`, avatar upload | all |
| Deactivate user | `PATCH /users/:id/status` | org_admin |

**Doc:** [apps/user-svc/customer-portal.md](./apps/user-svc/customer-portal.md) · [api/02-users.md](../api/02-users.md)

---

### 4.2 Projects & delivery (`project-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| Project list | `GET /projects` | all (scoped by membership) |
| Create project | `POST /projects` | manager+ |
| From template | `GET /projects/templates`, `POST /projects/from-template` | manager+ |
| Project detail / settings | `GET/PATCH /projects/:id` | project admin |
| Archive | `POST /projects/:id/archive` | manager+ |
| Members | `GET/POST/DELETE /projects/:id/members` | project admin |
| Board columns | `GET/PATCH /projects/:id/board` | project manager+ |
| Sprints | `GET/POST /projects/:id/sprints`, start/complete | manager+ · entitlement `pm.scrum` |
| Custom fields | `GET/POST/PATCH/DELETE /projects/:id/fields` | manager+ |
| Automations | `POST/DELETE /projects/:id/automations` | manager+ |
| Versions / releases | `GET/POST /projects/:id/versions` | manager+ |

**Doc:** [apps/project-svc/customer-portal.md](./apps/project-svc/customer-portal.md) · [api/03-projects.md](../api/03-projects.md)

---

### 4.3 Tasks & Kanban (`task-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| Kanban board | `GET /tasks/kanban?projectId=` | project member |
| Task list / search | `GET /tasks`, `GET /tasks/search` | member |
| Task detail | `GET /tasks/:id` | member |
| Create / update | `POST /tasks`, `PATCH /tasks/:id` | capability-based |
| Transition status | `POST /tasks/:id/transition` | developer+ |
| Comments | `GET/POST /tasks/:id/comments` | member |
| Worklogs / timer | `POST /tasks/:id/worklogs`, timer endpoints | developer+ |
| Epics | `/tasks/epics/*` | entitlement `pm.epics` |
| Schedule / Gantt | `GET /tasks/schedule` | member |
| Recurrence | `POST /tasks/:id/recurrence` | manager+ |
| Dependencies | `POST/DELETE /tasks/:id/dependencies` | developer+ |

**Doc:** [apps/task-svc/customer-portal.md](./apps/task-svc/customer-portal.md) · [api/04-tasks.md](../api/04-tasks.md) · [api/22-tasks-kanban-frontend.md](../api/22-tasks-kanban-frontend.md)

---

### 4.4 Time & attendance (`time-svc`)

| UI page | APIs | Roles | Entitlement |
|---------|------|-------|-------------|
| Check-in / out | `POST /time/checkin`, `checkout` | all | `hr.attendance` |
| Breaks | `POST /time/breaks/start`, `end` | all | `hr.attendance` |
| My sessions | `GET /time/sessions` | all | `hr.attendance` |
| Task timer | `POST /time/task-sessions/*` | all | `hr.attendance` |
| Leave requests | `GET/POST /time/leave` | all / approve manager+ | `hr.leave` |
| Shifts | `GET/POST /time/shifts` | manager+ | `hr.shifts` |
| Holidays | `GET/POST /time/holidays` | manager+ | `hr.shifts` |
| Disputes | `GET/POST /time/disputes` | all / resolve manager+ | `hr.disputes` |
| Team attendance | `GET /time/team/*` | manager+ | `hr.attendance` |

**Doc:** [apps/time-svc/customer-portal.md](./apps/time-svc/customer-portal.md) · [api/05-time.md](../api/05-time.md)

---

### 4.5 Monitoring & agent (`agent-svc`, `screenshot-svc`)

| UI page | APIs | Roles | Entitlement |
|---------|------|-------|-------------|
| Download agent | `GET /agent/download` | all | `monitor.agent` |
| Installations | `GET /agent/installations` | manager+ | `monitor.agent` |
| Live activity | `GET /activity/live` | manager+ | `monitor.agent` |
| Activity history | `GET /activity/*` | manager+ / own (employee) | `monitor.agent` |
| Screenshot gallery | `GET /screenshots` | manager+ | `monitor.screenshots` |
| Screenshot policy | `GET/PATCH /admin/monitoring-policy` | org_admin | `monitor.screenshots` |

**Doc:** [apps/agent-svc/customer-portal.md](./apps/agent-svc/customer-portal.md) · [apps/screenshot-svc/customer-portal.md](./apps/screenshot-svc/customer-portal.md)

---

### 4.6 Reports & analytics (`report-svc`)

| UI page | APIs | Roles | Entitlement |
|---------|------|-------|-------------|
| My reports | `GET /reports/me/*` | employee | `reports.productivity` |
| Team dashboard | `GET /reports/team/*` | manager+ | `reports.productivity` |
| Org reports | `GET /reports/org/*` | org_admin | `reports.productivity` |
| Export CSV/PDF | `POST /reports/*/export` | manager+ | `reports.exports` |
| KPI thresholds | `GET/POST /reports/thresholds` | org_admin | `reports.productivity` |
| Execution score | `GET /insights/execution-score` | manager+ | `reports.productivity` |
| AI standup summary | `GET /insights/standup-summary` | manager+ | `reports.productivity` |
| Saved views | `GET/POST/PATCH/DELETE /views` | all | `core.pm` |
| Dashboard widgets | `GET/PUT /dashboards/widgets` | all | `core.pm` |

**Doc:** [apps/report-svc/customer-portal.md](./apps/report-svc/customer-portal.md) · [api/08-reports.md](../api/08-reports.md)

---

### 4.7 Communication (`comm-svc`)

| UI page | APIs | Entitlement |
|---------|------|-------------|
| Channel list | `GET /channels` | `core.chat` |
| Create channel | `POST /channels` | `core.chat` |
| Messages | `GET/POST /channels/:id/messages` | `core.chat` |
| Threads | `GET/POST .../threads` | `core.chat` |
| Voice join | `POST /channels/:id/voice/join` | `collab.voice` |

**Doc:** [apps/comm-svc/customer-portal.md](./apps/comm-svc/customer-portal.md) · [api/26-communication-frontend-integration.md](../api/26-communication-frontend-integration.md)

---

### 4.8 Wiki (`notion-svc`)

| UI page | APIs | Entitlement |
|---------|------|-------------|
| Page tree | `GET /notion/pages` | `workspace.notion` |
| Page editor | `GET/PATCH /notion/pages/:id` | `workspace.notion` |
| Blocks | `GET/POST/PATCH/DELETE /notion/pages/:id/blocks` | `workspace.notion` |
| Share links | `POST /notion/pages/:id/share` | `workspace.notion` |
| Public page | `GET /public/notion/pages/:token` | no auth |

**Doc:** [apps/notion-svc/customer-portal.md](./apps/notion-svc/customer-portal.md) · [api/28-notion-frontend-integration.md](../api/28-notion-frontend-integration.md)

---

### 4.9 Meetings (`meeting-svc`)

| UI page | APIs | Entitlement |
|---------|------|-------------|
| List / schedule | `GET/POST /meetings` | `collab.meetings` |
| Join room | `GET /meetings/:id/join` | `collab.meetings` |
| Guest join | `GET /public/meetings/:code` | public link |

**Doc:** [apps/meeting-svc/customer-portal.md](./apps/meeting-svc/customer-portal.md) · [api/31-meetings-frontend-integration.md](../api/31-meetings-frontend-integration.md)

---

### 4.10 Notifications & webhooks (`notif-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| In-app feed | `GET /notifications` | all |
| Mark read | `PATCH /notifications/:id/read` | all |
| Preferences | `GET/PATCH /notifications/preferences` | all |
| Webhooks | `GET/POST/PATCH/DELETE /notifications/webhooks` | org_admin · `integrations.webhooks` |

**Doc:** [apps/notif-svc/customer-portal.md](./apps/notif-svc/customer-portal.md) · [api/09-notifications.md](../api/09-notifications.md)

---

### 4.11 Org admin (`admin-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| Monitoring policy | `GET/PATCH /admin/monitoring-policy` | org_admin |
| Policy acknowledgements | `GET /admin/policy-acknowledgements` | org_admin |
| Audit log | `GET /admin/audit-logs` | org_admin · `security.audit` |
| App classifications | `GET/POST /app-classifications` | manager+ / org_admin |

**Doc:** [apps/admin-svc/customer-portal.md](./apps/admin-svc/customer-portal.md) · [api/10-admin.md](../api/10-admin.md)

---

### 4.12 Billing (`billing-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| Public pricing | `GET /billing/plans` | public |
| Checkout | `POST /billing/checkout` | org_admin |
| Subscription | `GET /billing/subscription` | org_admin |
| Stripe portal | `POST /billing/portal` | org_admin |
| Seat usage | `GET /billing/usage` | org_admin |
| Validate coupon | `POST /billing/offers/validate` | public |

**Doc:** [apps/billing-svc/customer-portal.md](./apps/billing-svc/customer-portal.md) · [api/32-billing-frontend-integration.md](../api/32-billing-frontend-integration.md)

---

### 4.13 Compliance & enterprise (`compliance-svc`, `auth-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| GDPR export request | `POST /compliance/export` | org_admin |
| Export status / download | `GET /compliance/export/:jobId` | org_admin |
| Deletion request | `POST /compliance/delete` | org_admin |
| API keys | `GET/POST/DELETE /enterprise/api-keys` | org_admin |
| OAuth apps | `GET/POST /integrations/oauth/clients` | org_admin |
| SSO config | `GET/PATCH /enterprise/sso` | org_admin · `security.sso` |

SCIM is server-to-server (`/v1/scim/v2/*`) — configure in IdP, not in SPA.

**Doc:** [apps/compliance-svc/customer-portal.md](./apps/compliance-svc/customer-portal.md) · [apps/auth-svc/customer-portal.md](./apps/auth-svc/customer-portal.md)

---

### 4.14 Support (`support-svc`)

| UI page | APIs | Roles |
|---------|------|-------|
| My tickets | `GET /support/tickets` | all |
| Create ticket | `POST /support/tickets` | all |
| Ticket thread | `GET/POST /support/tickets/:id/messages` | all |

**Doc:** [apps/support-svc/customer-portal.md](./apps/support-svc/customer-portal.md)

---

### 4.15 Search & unified UX

| UI page | APIs | Roles |
|---------|------|-------|
| Global search | `GET /search?q=&type=` | all |
| Reindex (post-deploy) | `POST /search/reindex` | org_admin |

**Doc:** [apps/gateway/customer-portal.md](./apps/gateway/customer-portal.md) (search section)

---

## 5. Shared UI patterns

### 5.1 Data fetching

- Use **React Query / TanStack Query** with stale-time per domain (tasks: 30s, reports: 5m).
- Pass `orgId` implicitly via JWT — never send another org's ID.
- Paginate with `page` + `limit`; read `meta.total` from envelope.

### 5.2 Optimistic updates

Safe for: task status transition, Kanban reorder, notification read.  
Not safe for: billing, compliance delete, user deactivate — wait for server.

### 5.3 WebSocket subscriptions

On connect, join org room. Subscribe to `task.updated`, `notification.created` for active project views.

### 5.4 File uploads

Avatar, attachments, notion assets: use presigned URL flow from API responses (see per-domain docs).

---

## 6. Remove from legacy portal

| Remove | Reason |
|--------|--------|
| `/superadmin` routes | Platform admin is separate app |
| `super_admin` role checks | Deprecated on customer plane |
| `/v1/super-admin/*` calls | Use platform portal |
| In-app plan builder | Lives in Taskio admin |

---

## 7. Implementation checklist

### P0 — MVP
- [ ] Auth (login, refresh, logout, invite)
- [ ] Role-based shell (`/admin` vs `/employee`)
- [ ] Projects list + detail
- [ ] Kanban + task CRUD
- [ ] User profile

### P1 — SaaS
- [ ] Entitlement-gated sidebar
- [ ] Billing pages (org_admin)
- [ ] Registration + pricing
- [ ] Org switcher (multi-org)

### P2 — Productivity
- [ ] Time check-in/out
- [ ] Reports (my + team)
- [ ] Notifications

### P3 — Collaboration
- [ ] Channels + messages
- [ ] Meetings
- [ ] Notion wiki

### P4 — Enterprise
- [ ] SSO settings UI
- [ ] API keys
- [ ] Compliance export UI
- [ ] Audit log viewer
- [ ] Search + saved views

---

## 8. Related documents

| Doc | Purpose |
|-----|---------|
| [00-ARCHITECTURE-ROLES-AND-AUTH.md](./00-ARCHITECTURE-ROLES-AND-AUTH.md) | Roles & JWT |
| [api/35-customer-portal-saas-frontend-guide.md](../api/35-customer-portal-saas-frontend-guide.md) | Earlier SaaS migration notes |
| [API_FOR_FRONTEND.md](../API_FOR_FRONTEND.md) | OpenAPI codegen |
| [PERMISSION_MATRIX.md](../PERMISSION_MATRIX.md) | Task capabilities |
