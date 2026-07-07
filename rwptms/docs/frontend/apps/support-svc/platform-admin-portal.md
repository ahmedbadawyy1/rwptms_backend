# support-svc — Company Admin Portal (Detailed Spec)

**Epic:** E5 Support operations  
**User stories:** PA-E5-01, PA-E5-02, PA-E5-03  
**Phase:** 3 (after billing + tenants stable)

---

## 1. Overview

Platform staff handle **customer support tickets** submitted from the workspace portal (`POST /v1/support/tickets`).

**Requires:** `support-svc` running locally and in production.

**Roles:** `platform_admin` + `platform_support` (both have full queue access)

**Endpoint contracts:** [api-reference/platform-admin-api.md](../../api-reference/platform-admin-api.md) — Support section

---

## 2. Files to create / update

```
admin-portal/src/
  api/support-admin.ts
  pages/support/SupportListPage.tsx      # replace stub
  pages/support/SupportDetailPage.tsx  # build new
  components/support/TicketStatusBadge.tsx
  components/support/MessageThread.tsx
  components/support/ReplyComposer.tsx
  components/support/AssignOperatorSelect.tsx
```

---

## 3. Support queue (`/support`)

### API

```http
GET /v1/platform/support/tickets?status=open&page=1&limit=20
```

### Ticket list item

```typescript
interface SupportTicketSummary {
  id: string;
  orgId: string;
  orgName?: string;
  subject: string;
  status: TicketStatus;
  priority?: 'low' | 'normal' | 'high';
  assigneeOperatorId?: string;
  assigneeName?: string;
  createdAt: string;
  updatedAt: string;
  createdByUserId?: string;
}

type TicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_customer'
  | 'resolved'
  | 'closed';
```

### UI layout

```
┌─────────────────────────────────────────────────────────┐
│ Support queue                                            │
├─────────────────────────────────────────────────────────┤
│ [Open] [In progress] [Waiting] [Resolved] [All]         │
├──────┬────────────┬─────────────────┬────────┬─────────┤
│ ID   │ Organization│ Subject         │ Status │ Updated │
├──────┴────────────┴─────────────────┴────────┴─────────┤
│ ... rows, click → /support/:id                           │
└─────────────────────────────────────────────────────────┘
```

### Status filter tabs

Map tab → `?status=` query param. Default: `open`.

**Acceptance:** PA-E5-01

---

## 4. Ticket detail (`/support/:ticketId`)

### API

```http
GET /v1/platform/support/tickets/:id
```

### Detail payload

```typescript
interface SupportTicketDetail extends SupportTicketSummary {
  messages: SupportMessage[];
  orgSlug?: string;
}

interface SupportMessage {
  id: string;
  body: string;
  authorType: 'customer' | 'operator';
  authorName?: string;
  operatorId?: string;
  createdAt: string;
}
```

### Thread UI

```
┌─────────────────────────────────────────┐
│ #TKT-1042 · Acme Inc    [status ▼]      │
│ Subject: Billing checkout failed         │
│ Org: [link to /tenants/:orgId]          │
├─────────────────────────────────────────┤
│  Customer (Jane) · 2h ago                 │
│  Checkout returns 500 after card entry    │
│                                         │
│  Operator (You) · 1h ago                  │
│  We are investigating Stripe webhook    │
├─────────────────────────────────────────┤
│ [Reply textarea]              [Send]    │
│ Assignee: [operator dropdown]           │
└─────────────────────────────────────────┘
```

- Customer messages: left-aligned, neutral background
- Operator messages: right-aligned or branded color

**Acceptance:** PA-E5-02

---

## 5. Reply to ticket

### API

```http
POST /v1/platform/support/tickets/:id/messages
```

### Body

```json
{
  "body": "We have fixed checkout — please retry.",
  "operatorId": "<from JWT sub>"
}
```

Get `operatorId` from decoded platform JWT (`sub`).

On success: append message to thread, clear composer.

---

## 6. Update status

### API

```http
PATCH /v1/platform/support/tickets/:id/status
{ "status": "in_progress" }
```

### Status workflow

```
open → in_progress → waiting_customer → resolved → closed
```

Dropdown in ticket header. Confirm when closing.

---

## 7. Assign operator

### API

```http
PATCH /v1/platform/support/tickets/:id/assign
{ "operatorId": "uuid" }
```

### Operator dropdown

Load options from `GET /v1/platform/operators` (admin only endpoint — cache for support UI or add support-readable assignee list).

Show current assignee name in header.

**Acceptance:** PA-E5-03

---

## 8. Navigation integration

| From | To |
|------|-----|
| Ticket row `orgName` | `/tenants/:orgId` |
| Tenant detail | Future: "Support tickets" tab (optional) |
| Dashboard quick link | `/support?status=open` |

---

## 9. Error handling

| Case | UI |
|------|-----|
| support-svc down | Banner: "Support service unavailable" |
| 404 ticket | Redirect to queue |
| Empty queue | Illustration + "No open tickets" |

---

## 10. Checklist

- [ ] Replace stub `SupportListPage` with real API
- [ ] Status filter tabs
- [ ] Ticket detail page with thread
- [ ] Reply composer
- [ ] Status dropdown
- [ ] Assign operator
- [ ] Link orgId → tenant detail
- [ ] Sidebar link visible to support + admin
- [ ] Verify `support-svc` in docker-compose

---

## 11. Customer side (reference)

Customers create tickets in **workspace portal** — see [customer-portal.md](./customer-portal.md).

---

## 12. Related docs

- [03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md](../../03-PLATFORM-ADMIN-IMPLEMENTATION-PLAN.md) Phase 3
- [api/38-usage-quotas-support-billing.md](../../../api/38-usage-quotas-support-billing.md)
