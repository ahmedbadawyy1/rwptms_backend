# Frontend guide: Teams (admin, manager, employee)

How to use **Teams** from the web or mobile app via the **API Gateway** (`/v1`). Teams drive **team channels** in comm (chat) and **reports** scoped by `teamId` where applicable.

---

## 1. Base URL, auth, and roles

| Item | Value |
|------|--------|
| **REST base** | `{GATEWAY_URL}/v1` |
| **Auth** | `Authorization: Bearer <access_token>` |
| **JWT** | Includes `userId`, `orgId`, `role` |

### Roles (from JWT `role`)

| Role | Typical UI |
|------|------------|
| **`org_admin`** | Full org settings; team CRUD and membership |
| **`manager`** | Same team APIs as org admin for **teams** (gateway allows both) |
| **`employee`** | **Read** team list only; **no** team create/edit/delete or membership changes via these endpoints |

The gateway enforces **`RolesGuard`** on mutating team routes: only **`org_admin`** and **`manager`**.

---

## 2. REST endpoints — Teams

All paths are under **`/v1`**.

| Method | Path | Who | Purpose |
|--------|------|-----|---------|
| `GET` | `/teams` | **All org members** | Paginated list of **all teams in the organization** |
| `POST` | `/teams` | **Admin, manager** | Create team |
| `PATCH` | `/teams/:id` | **Admin, manager** | Update team |
| `DELETE` | `/teams/:id` | **Admin, manager** | Delete team (and team membership rows) |
| `POST` | `/teams/:id/members` | **Admin, manager** | Add a user to the team |
| `DELETE` | `/teams/:id/members/:userId` | **Admin, manager** | Remove a user from the team |

There is **no** `GET /teams/:id` on the gateway today. Use **`GET /teams`** (pagination) and cache the selected row, or keep `teamId` from navigation state.

### Query parameters — `GET /teams`

Uses the shared pagination DTO (e.g. `page`, `limit`). Response shape matches other list endpoints: **`data`** array + **`meta`** (`total`, `page`, `limit`, `totalPages`).

---

## 3. Request bodies

### `POST /teams` — `CreateTeamDto`

| Field | Required | Notes |
|-------|----------|--------|
| **`name`** | Yes | Display name |
| **`description`** | No | |
| **`managerId`** | No | UUID of team manager. If omitted, backend defaults manager to **`creatorUserId`** (the caller) |
| **`color`** | No | Optional UI token (string) |

**Backend behavior:** The **creator** is always added as a **team member**. If **`managerId`** is set and differs from the creator, the **manager** is also added as a member.

### `PATCH /teams/:id` — `UpdateTeamDto`

All fields optional: **`name`**, **`description`**, **`managerId`**, **`color`**.

### `POST /teams/:id/members` — `AddTeamMemberDto`

| Field | Required | Notes |
|-------|----------|--------|
| **`userId`** | Yes | User to add (must be in the same org; enforced server-side) |
| **`role`** | No | Accepted by the API; **team_members** table currently stores `teamId` + `userId` only — treat as reserved for future use |

---

## 4. Team object shape (response)

Aligned with user-svc **`teams`** table / `Team` entity:

| Field | Type | Notes |
|-------|------|--------|
| **`id`** | UUID | |
| **`organizationId`** | UUID | Same as JWT `orgId` |
| **`name`** | string | |
| **`description`** | string \| null | |
| **`managerId`** | UUID \| null | |
| **`color`** | string \| null | |
| **`createdAt`**, **`updatedAt`** | ISO date | |

List responses do **not** include member lists or counts; you load members via related APIs (see §6).

---

## 5. Admin & manager — UI flows

| Goal | API |
|------|-----|
| Team directory / admin table | `GET /teams` with pagination |
| Create team | `POST /teams` |
| Rename / change manager / color | `PATCH /teams/:id` |
| Add someone | `POST /teams/:id/members` with `{ userId }` |
| Remove someone | `DELETE /teams/:id/members/:userId` |
| Delete team | `DELETE /teams/:id` |

**After mutations:** refresh the team list and any **channel** sidebar if you show team-linked chats (comm may emit updates; see §7).

**Error handling:** Use HTTP status and error body from the gateway (4xx validation, 403 if role wrong, 404 if team not in org).

---

## 6. Employees — UI flows

| Goal | API / approach |
|------|----------------|
| See org teams | `GET /teams` — returns **every team in the org** (same as admins). Filter in UI for **“my teams”** if product requires it (backend does not filter by membership here). |
| Know membership | There is **no** `GET /teams/:id/members` on the gateway. Options: (1) **`GET /v1/channels/:channelId`** for the **team channel** — **`members`** lists who is in that chat (same people as team for chat purposes); (2) for **admin-only** directory: **`GET /v1/users?teamId=`** (managers/admins only). |
| Open team chat | Resolve **team channel** via **`GET /v1/channels`** and `type === 'team'` + matching **`teamId`**, or store `channelId` when opening the team. See **[FRONTEND_COMMUNICATION.md](./FRONTEND_COMMUNICATION.md)**. |

Employees **cannot** call `POST/PATCH/DELETE` teams or member routes; hide those actions or show disabled state with **403** if called anyway.

---

## 7. Side effects (backend events)

Relevant to refresh / realtime:

- **Team created:** comm-svc typically creates a **team channel** and adds members (see comm docs / `team.created` handling). New members added later fire **`team.member_added`** so comm can add them to the channel.
- **Team deleted:** team membership rows removed; team channel behavior depends on comm implementation (archive or delete — confirm in deployment).

Frontend should **reload** `GET /v1/channels` after team create/delete/member change if the sidebar shows team channels.

---

## 8. Related APIs (not under `/teams`)

| Need | Endpoint | Notes |
|------|----------|--------|
| Users in a team (admin/manager) | `GET /v1/users?teamId=<uuid>&page=&limit=` | **`search`**, **`role`**, **`status`** also supported |
| People to add to a team | `GET /v1/users` (org directory) or search | Restricted to **admin/manager** for full user list |
| DM / peer search (any member) | `GET /v1/users/org-peers` | See **FRONTEND_COMMUNICATION.md** |
| Team productivity report | `GET /v1/reports/team/:teamId` | See report Swagger; may require appropriate role |

---

## 9. Swagger

Open **`{GATEWAY_URL}/api/docs`**, authorize with a token, and use the **Users** tag for **`/teams`** routes (grouped with user domain in this project).

---

## 10. Suggested implementation checklist

1. Read **`role`** from JWT / profile.
2. **Employees:** show `GET /teams` (optional filter to “my teams” using channel membership or client rules).
3. **Managers/admins:** same + create/edit/delete + member add/remove.
4. Deep-link **team → chat** using **`teamId`** ↔ **`GET /v1/channels`**.
5. After team membership changes, refetch **channels** and **team channel members** if your UI shows them.
