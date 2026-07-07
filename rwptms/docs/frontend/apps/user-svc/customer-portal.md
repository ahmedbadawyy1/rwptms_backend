# user-svc — Customer SaaS Portal

**Gateway:** `/v1/users`, `/v1/teams`, `/v1/organizations`, `/v1/auth/me`  
**Service:** `user-svc`

Organization directory, profiles, teams, invites, org settings.

---

## 1. Roles matrix

| Action | employee | manager | org_admin |
|--------|:--------:|:-------:|:---------:|
| View/edit own profile | ✓ | ✓ | ✓ |
| Change own password | ✓ | ✓ | ✓ |
| Upload own avatar | ✓ | ✓ | ✓ |
| List all users | — | ✓ | ✓ |
| Invite users | — | ✓ | ✓ |
| Bulk invite | — | ✓ | ✓ |
| Edit member profile | — | ✓ | ✓ |
| Deactivate/activate user | — | — | ✓ |
| Teams CRUD | — | ✓ | ✓ |
| Org settings (`/organizations/me`) | — | — | ✓ |
| Org stats | — | ✓ | ✓ |

---

## 2. Pages to build

### Employee area

| Route | APIs |
|-------|------|
| `/employee/settings/profile` | `GET/PATCH /users/me`, avatar |
| `/employee/settings/password` | `POST /auth/change-password` |

### Admin area

| Route | APIs |
|-------|------|
| `/admin/users` | `GET /users?page&limit&search&status` |
| `/admin/users/:id` | `GET /users/:id`, activity summary |
| `/admin/users/invite` | `POST /users/invite`, `invite-bulk` |
| `/admin/teams` | `GET/POST/PATCH/DELETE /teams` |
| `/admin/teams/:id` | `POST/DELETE /teams/:id/members` |
| `/admin/settings/organization` | `GET/PATCH /organizations/me` |

---

## 3. API reference

### Profile (all roles)

| Method | Path |
|--------|------|
| GET | `/users/me` or `/auth/me` |
| PATCH | `/users/me` |
| POST | `/auth/me/avatar` |
| GET | `/auth/me/avatar` |
| DELETE | `/auth/me/avatar` |
| POST | `/auth/change-password` |

### Directory (manager+)

| Method | Path |
|--------|------|
| GET | `/users?page&limit&search&role&status` |
| GET | `/users/org-peers` | Compact list for assignee pickers |
| GET | `/users/:id` |
| GET | `/users/:id/avatar` |
| POST | `/users/:id/avatar` |
| PATCH | `/users/:id` |
| GET | `/users/:id/activity-summary` |

### Invites (manager+)

| Method | Path |
|--------|------|
| POST | `/users/invite` — `{ email, role, teamIds?, firstName?, lastName? }` |
| POST | `/users/invite-bulk` |
| POST | `/users/:id/invite-resend` |
| DELETE | `/users/:id/pending-invite` |

### Lifecycle (org_admin)

| Method | Path |
|--------|------|
| POST | `/users/:id/deactivate` |
| POST | `/users/:id/activate` |

### Organization (org_admin)

| Method | Path |
|--------|------|
| GET | `/organizations/me` |
| PATCH | `/organizations/me` — name, timezone, logo |
| GET | `/organizations/me/stats` — seat counts |

### Teams (manager+)

| Method | Path |
|--------|------|
| GET | `/teams` |
| POST | `/teams` |
| PATCH | `/teams/:id` |
| DELETE | `/teams/:id` |
| POST | `/teams/:id/members` |
| DELETE | `/teams/:id/members/:userId` |

---

## 4. UI specifications

### User directory table

| Column | Source |
|--------|--------|
| Avatar | `/users/:id/avatar` URL |
| Name | `firstName`, `lastName` |
| Email | `email` |
| Role | Badge: employee / manager / org_admin |
| Status | active, invited, suspended |
| Teams | chips |
| Actions | Edit, resend invite (if invited), deactivate |

### Invite modal

Fields:
- Email (required)
- Role dropdown (employee, manager, org_admin — restrict org_admin to org_admin only)
- Teams multi-select
- Optional first/last name

On success: toast + row with status `invited`.

### Assignee picker (shared component)

Use `GET /users/org-peers` — lightweight list for task assignee dropdowns across app.

---

## 5. User status UX

| `status` | Display |
|----------|---------|
| `active` | Green dot |
| `invited` | Yellow + "Pending" + resend/cancel for admins |
| `suspended` | Red + block from assignee lists |
| `inactive` | Gray |

---

## 6. State management

```typescript
// React Query keys
['users', { page, search, status }]
['users', userId]
['teams']
['org', 'me']
['users', 'peers'] // staleTime: 5min — shared pickers
```

---

## 7. Checklist

- [ ] Profile settings page
- [ ] User directory with pagination
- [ ] Invite + bulk invite
- [ ] Pending invite actions
- [ ] Teams admin
- [ ] Org settings (org_admin)
- [ ] `OrgPeersSelect` shared component
- [ ] Avatar upload with preview

**Deep dive:** [api/02-users.md](../../../api/02-users.md) · [FRONTEND_TEAMS.md](../../../FRONTEND_TEAMS.md)
