# Auth API — Request & Response Models

Base path: **`/v1/auth`**. No auth header for login/register/refresh; use **Bearer token** for logout, MFA setup, etc.

---

## POST /v1/auth/register

**Request body:** `RegisterRequest`

```ts
{
  orgName: string;
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  timezone?: string;
}
```

**Response:** `IApiResponse<{ orgId: string; user: User; organization: Organization }>`

---

## POST /v1/auth/login

**Request body:** `LoginRequest`

```ts
{
  email: string;
  password: string;
  orgId?: string;           // pick org when user has multiple memberships
  workspaceSlug?: string;   // optional; gateway injects from subdomain when omitted
  device_info?: Record<string, unknown>;
}
```

**Response (200):**

| Outcome | `data` shape |
|---------|----------------|
| Success (single org or org selected) | `{ access_token, refresh_token, expires_in?, orgId, slug, role, workspaceUrl }` |
| MFA required | `{ status: 'mfa_required', mfa_token }` |
| Multi-org picker | `{ status: 'org_selection_required', login_session, memberships[] }` |

`memberships[]`: `{ orgId, orgName, slug, role, workspaceUrl }`.

See [36-multi-org-login.md](./36-multi-org-login.md) for the full Jira-style flow.

**Error:** 401 UNAUTHORIZED, 403 ACCOUNT_SUSPENDED / NO_ORG_ACCESS / FORBIDDEN, 429 too many attempts

---

## POST /v1/auth/login/select-org

**Request body:**

```ts
{
  login_session: string;  // from org_selection_required (5 min TTL)
  orgId: string;
}
```

**Response:** Same as successful login — `{ access_token, refresh_token, orgId, slug, role, workspaceUrl }`.

---

## GET /v1/auth/memberships

**Auth:** Bearer required.

**Response:**

```ts
{
  memberships: Array<{
    orgId: string;
    orgName: string;
    slug: string;
    role: string;
    userId: string;
    workspaceUrl: string;
  }>;
}
```

---

## POST /v1/auth/switch-org

**Auth:** Bearer required.

**Request body:**

```ts
{
  orgId: string;
  refresh_token?: string;  // when sent, current refresh session is revoked
}
```

**Response:** Same token pair as login success for the target org.

---

## POST /v1/auth/refresh

**Request body:** `RefreshRequest`

```ts
{ refresh_token: string }
```

**Response:** `IApiResponse<LoginResponse>` → `{ access_token, refresh_token, expires_in? }`

---

## POST /v1/auth/logout

**Auth:** Bearer required.

**Request body:** none (optional empty `{}`).

**Response:** `IApiResponse<{ message?: string }>`

---

## POST /v1/auth/logout-all

**Auth:** Bearer required.

**Request body:** none.

**Behavior:** Revokes **every** session **including the current device**. Use for full sign-out everywhere.

**Response:** `IApiResponse<{ success: true }>`

---

## GET /v1/auth/sessions

**Auth:** Bearer required.

**Query (optional):** `currentSessionId` — refresh-token row id (`jti` from stored `refresh_token` JWT payload) to mark `isCurrent: true` on one row.

**Response:** `IApiResponse<AuthSession[]>`

```ts
interface AuthSession {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}
```

---

## POST /v1/auth/sessions/revoke-others

**Auth:** Bearer required.

**Use for:** Profile → “إلغاء كافة الجلسات” / Cancel all sessions (keep current device logged in).

**Request body:**

```ts
{ refresh_token: string }
```

**Response:** `IApiResponse<{ revokedCount: number }>`

**Notes:** Send the **current** `refresh_token` from local storage. Do **not** call `logout-all` for this UX.

---

## DELETE /v1/auth/sessions/:sessionId

**Auth:** Bearer required.

**Query (optional):** `currentSessionId` — prevents revoking the active session by mistake.

**Response:** `IApiResponse<{ revoked: true }>`

---

## POST /v1/auth/forgot-password

**Request body:** `ForgotPasswordRequest`

```ts
{ email: string }
```

**Response:** `IApiResponse<{ message?: string }>`

---

## POST /v1/auth/reset-password

**Request body:** `ResetPasswordRequest`

```ts
{ token: string; password: string }
```

**Response:** `IApiResponse<{ message?: string }>`

---
## POST /v1/auth/invite/accept

**Auth:** none (public).

**Request body:** `AcceptInviteRequest`

```ts
{
  token: string;
  password: string; // min 8 characters (gateway validation)
  firstName: string;
  lastName: string;
}
```

**Response:** `IApiResponse<AcceptInviteResponse>`

```ts
{
  valid: true;
  orgId: string;
  email: string;
  role: string;
}
```

The API does **not** return JWTs here. After success, call **`POST /v1/auth/login`** with the same `email` and `password` (or redirect to your login page).

---

### Frontend: invitation landing page

The invitation email links to your **SPA** at:

`{PUBLIC_APP_URL}/invite?token=<invitation_token>`

(`PUBLIC_APP_URL` is configured for **notif-svc**; local dev often falls back to `http://localhost:5173`.)

| What to build | Details |
|----------------|---------|
| **Route** | e.g. `/invite` — must match the path used in the email (`…/invite?token=…`). |
| **Token** | Read from the **query string**: `token` (e.g. `useSearchParams()` in React Router, `route.query.token` in Vue, etc.). Do **not** put the token in the path unless you change the email template / notif-svc. |
| **If `token` is missing** | Show an error: “Invalid invitation link.” |
| **Form** | Password (+ confirm), first name, last name. |
| **Submit** | `POST /v1/auth/invite/accept` with JSON body `{ token, password, firstName, lastName }`. |
| **On success** | Call `POST /v1/auth/login` with `{ email: data.email, password }` (use email from accept response or from your form state), then store `access_token` / `refresh_token` and redirect to the app home (or onboarding). |
| **On error** | Show server message (e.g. expired or invalid token, validation). |

**Flow summary:** Email link → open `/invite?token=…` → user sets password and name → **invite/accept** → **login** → app.

---

## POST /v1/auth/mfa/setup

**Auth:** Bearer required.

**Request body:** none.

**Response:** `IApiResponse<{ secret: string; qrCodeUrl?: string; backupCodes?: string[] }>`

---

## POST /v1/auth/mfa/verify

**Auth:** Bearer required.

**Request body:** `MfaVerifyRequest`

```ts
{ code: string }  // 6 digits
```

**Response:** `IApiResponse<{ message?: string }>`

---

## POST /v1/auth/mfa/disable

**Auth:** Bearer required.

**Request body:** none.

**Response:** `IApiResponse<{ message?: string }>`

---

## POST /v1/auth/mfa/challenge

**Request body:** `MfaChallengeRequest`

```ts
{
  mfa_token: string;
  code: string;              // 6 digits
  orgId?: string;            // multi-org: select org after MFA
  workspaceSlug?: string;    // multi-org: auto-select from subdomain
}
```

**Response:** `IApiResponse<LoginResponse>` (may include `org_selection_required` — see [36-multi-org-login.md](./36-multi-org-login.md))

---

## POST /v1/auth/mfa/send-otp

**Request body:** `MfaSendOtpRequest`

```ts
{ mfa_token: string }
```

**Response:** `IApiResponse<{ message?: string }>`

---

