# Users API — Request & Response Models

Base path: **`/v1`** (user routes live under `/v1/auth/me`, `/v1/organizations/me`, etc.).  
**Auth:** Bearer required for all.

---

## User enums

**`User.status`** uses the `UserStatus` enum:

| Value      | Meaning |
|-----------|---------|
| `active`  | User can sign in and use the system |
| `inactive`| Deactivated (e.g. left org); cannot sign in |
| `invited` | Invitation sent, not yet accepted |
| `suspended` | Temporarily blocked |

**`User.role`** uses the `UserRole` enum: `super_admin` \| `org_admin` \| `manager` \| `employee`.

---

## GET /v1/auth/me

**Response:** `IApiResponse<User & { organization?: Organization }>`  
Typical `User`: `{ id, organizationId, email, firstName, lastName, role, status, timezone, ... }`

---

## PATCH /v1/auth/me

**Request body:** `UpdateMeRequest`

```ts
{
  email?: string;
  firstName?: string;
  lastName?: string;
  department?: string;
  jobTitle?: string;
  phone?: string;
  timezone?: string;
  avatarUrl?: string;  // optional: set via PATCH or POST /v1/auth/me/avatar (MinIO)
}
```

**Response:** `IApiResponse<User>`

---

## Profile image (avatar) — MinIO

Profile images are stored in **MinIO** (same S3-compatible storage as screenshots and task attachments). Use these endpoints to upload and serve avatars.

- **Upload (current user):** `POST /v1/auth/me/avatar` — multipart form field `avatar` (PNG or JPEG, max 5MB). Image is converted to WebP and stored; `User.avatarUrl` is set to the storage path.
- **Upload (admin, for another user):** `POST /v1/users/:id/avatar` — same as above but for user `:id`. Requires **org_admin** or **manager**. Multipart form field `avatar` (PNG or JPEG, max 5MB).
- **Stream current user:** `GET /v1/auth/me/avatar` — returns `image/webp` or 404 if none set.
- **Stream any user (same org):** `GET /v1/users/:id/avatar` — returns `image/webp` or 404. Any authenticated org member can request.
- **Remove (current user):** `DELETE /v1/auth/me/avatar` — deletes from MinIO and clears `avatarUrl`.

For display in the UI, use the API URLs: `GET /v1/auth/me/avatar` for the current user, and `GET /v1/users/{userId}/avatar` for other users (e.g. `src={apiBase}/v1/users/${user.id}/avatar`). When `User.avatarUrl` starts with `avatars/`, it is the MinIO key; prefer the stream endpoints for `<img>` sources.

---

## POST /v1/auth/change-password

**Request body:** `ChangePasswordRequest`

```ts
{ currentPassword: string; newPassword: string }
```

**Response:** `IApiResponse<{ message?: string }>`

---

## GET /v1/organizations/me

**Response:** `IApiResponse<Organization>`  
e.g. `{ id, name, slug, timezone, logoUrl, plan, maxUsers, workStartTime, workEndTime, workDays, ... }`

---

## PATCH /v1/organizations/me

**Request body:** `{ name?, logoUrl?, timezone?, workStartTime?, workEndTime?, workDays? }`

**Response:** `IApiResponse<Organization>`

---

## GET /v1/users

**Query:** `PaginationQuery & { search?: string; role?: string; status?: string; teamId?: string }`

**Response:** `IApiResponse<User[]>` with `meta: IPaginationMeta`

---

## POST /v1/users/invite

**Request body:** `InviteUserRequest`

```ts
{
  email: string;
  role: string;
  firstName?: string;
  lastName?: string;
  avatarUrl?: string;  // optional profile image URL
}
```

**Response:** `IApiResponse<{ user: User; inviteToken?: string }>`

---

## POST /v1/users/:id/invite-resend

**Who:** `org_admin` or `manager` (same organization only).

Resends invitation for a **pending invited** user only (`status = invited`).

- Revokes old invite tokens for that email in the org.
- Generates a fresh token.
- Triggers invitation email event again.

**Response:** `IApiResponse<{ user: User; invitationToken: string }>`

---

## DELETE /v1/users/:id/pending-invite

**Who:** `org_admin` or `manager` (same organization only).

Hard-deletes a user **only when** their status is still `invited` (not accepted yet).

- Revokes outstanding invite tokens for that email in the org.
- Permanently removes pending invited user record.
- Allows inviting the same email again later.

**Response:** `IApiResponse<{ success: true }>`

---

## GET /v1/users/:id

**Response:** `IApiResponse<User>`

---

## PATCH /v1/users/:id

**Who:** `org_admin` or `manager` (same organization only).

**Request body:** `UpdateUserRequest`

```ts
{
  firstName?: string;
  lastName?: string;
  role?: string;       // one of: super_admin | org_admin | manager | employee
  status?: string;
  timezone?: string;
  avatarUrl?: string;  // optional profile image URL
}
```

**Response:** `IApiResponse<User>`

**Change a user's role (admin):** Send `PATCH /v1/users/{userId}` with body `{ "role": "manager" }` (or `"org_admin"`, `"employee"`). The caller must be an org admin or manager in the same organization. Only `super_admin` can set `role: "super_admin"` (enforced in backend).

---

## POST /v1/teams

**Request body:** `CreateTeamRequest`

```ts
{ name: string; description?: string }
```

**Response:** `IApiResponse<Team>`

---

## PATCH /v1/teams/:id

**Request body:** `UpdateTeamRequest`

```ts
{ name?: string; description?: string }
```

**Response:** `IApiResponse<Team>`

---

## POST /v1/teams/:id/members

**Request body:** `AddTeamMemberRequest`

```ts
{ userId: string; role?: string }
```

**Response:** `IApiResponse<TeamMember>`

---

## DELETE /v1/teams/:id/members/:userId

**Response:** `IApiResponse<{ deleted: boolean }>`

---

## Frontend handling for pending invites

Recommended SaaS-style states and actions in users table:

- `status = invited`:
  - Show **Resend invite** action -> `POST /v1/users/:id/invite-resend`
  - Show **Delete pending invite** action -> `DELETE /v1/users/:id/pending-invite`
- `status != invited`:
  - Hide/disable both actions

Suggested error UX:

- `VALIDATION_ERROR`: show clear inline message (e.g. "User already accepted invite" or "Only invited users can be deleted")
- `NOT_FOUND`: show "User no longer exists", then refresh list

After success:

- On resend: show toast "Invitation resent"
- On delete pending: remove row from list (or refetch users) and allow reinvite flow
