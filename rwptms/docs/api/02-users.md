# Users API — Request & Response Models

Base path: **`/v1`** (user routes live under `/v1/auth/me`, `/v1/organizations/me`, etc.).  
**Auth:** Bearer required for all.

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
  timezone?: string;
}
```

**Response:** `IApiResponse<User>`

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
}
```

**Response:** `IApiResponse<{ user: User; inviteToken?: string }>`

---

## GET /v1/users/:id

**Response:** `IApiResponse<User>`

---

## PATCH /v1/users/:id

**Request body:** `UpdateUserRequest`

```ts
{
  firstName?: string;
  lastName?: string;
  role?: string;
  status?: string;
  timezone?: string;
}
```

**Response:** `IApiResponse<User>`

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
