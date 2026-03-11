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
  device_info?: Record<string, unknown>;
}
```

**Response (200):**  
- Normal: `IApiResponse<LoginResponse>` → `{ access_token, refresh_token, expires_in? }`  
- MFA required: `IApiResponse<LoginResponseMfaRequired>` → `{ status: 'mfa_required', mfa_token }`

**Error:** 401 UNAUTHORIZED, 403 ACCOUNT_SUSPENDED, 429 too many attempts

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

**Response:** `IApiResponse<{ message?: string }>`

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

**Request body:** `AcceptInviteRequest`

```ts
{
  token: string;
  password: string;
  firstName?: string;
  lastName?: string;
}
```

**Response:** `IApiResponse<{ user: User; organization: Organization }>`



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
{ mfa_token: string; code: string }  // 6 digits
```

**Response:** `IApiResponse<LoginResponse>`

---

## POST /v1/auth/mfa/send-otp

**Request body:** `MfaSendOtpRequest`

```ts
{ mfa_token: string }
```

**Response:** `IApiResponse<{ message?: string }>`

---

