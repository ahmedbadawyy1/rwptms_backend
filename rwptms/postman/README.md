# RWPTMS — Postman Collection (Auth & User APIs)

Import **`RWPTMS_Auth_User_APIs.postman_collection.json`** into Postman to test auth-svc and user-svc endpoints via the gateway.

## Base URL

- **Gateway:** `http://localhost:3000` (collection variable `baseUrl`)

## How to run the project

From the **`rwptms`** project root:

### 1. Start infrastructure (Docker)

```bash
cd /path/to/rwptms
docker compose up -d postgres-auth postgres-users nats redis
```

### 2. Start services (3 terminals)

**Terminal 1 — Gateway (port 3000):**
```bash
pnpm run start:dev
```

**Terminal 2 — Auth service (port 3001):**
```bash
pnpm exec nest start auth-svc --watch
```

**Terminal 3 — User service (port 3002):**
```bash
pnpm exec nest start user-svc --watch
```

### 3. Test with Postman

**Important:** Auth endpoints (Register, Login, etc.) only work if **auth-svc** is running. If you get `"There are no subscribers listening to that message (auth.register)"`, start auth-svc in a second terminal (see step 2, Terminal 2).

1. **Register** or **Login** (Auth folder). Login/Refresh automatically save `access_token` and `refresh_token` to collection variables.
2. **Get Me** (User — Me & Org) to load `userId` for user/team requests.
3. **Create Team** to set `teamId` for team member operations.

Protected routes use Bearer `{{access_token}}` (set by folder auth). No auth is sent for Register, Login, Refresh, Forgot/Reset Password, MFA Send OTP, MFA Challenge, Invite Accept.

## Collection variables

| Variable        | Set by              | Use |
|----------------|---------------------|-----|
| `baseUrl`      | default `http://localhost:3000` | All requests |
| `access_token` | Login / Refresh / MFA Challenge | Bearer auth |
| `refresh_token`| Login / Refresh / MFA Challenge | Refresh request body |
| `mfa_token`    | Login (when response is `mfa_required`) | MFA Send OTP and MFA Challenge body |
| `userId`       | Get Me              | Get/Update/Deactivate User, Activity, Team members |
| `teamId`       | Create Team         | Update/Delete team, Add/Remove member |

## MFA flow

1. **Login** with an account that has MFA enabled → response includes `status: "mfa_required"` and `mfa_token` (saved to `{{mfa_token}}`).
2. Either:
   - **MFA Send OTP** → sends a 6-digit code to the user’s email. Use that code in **MFA Challenge**.
   - Or use the 6-digit code from your authenticator app in **MFA Challenge**.
3. **MFA Challenge** with `mfa_token` and `code` → returns `access_token` and `refresh_token` (saved to collection variables).

To enable MFA: **Login** → **MFA Setup** (Bearer) → scan QR with app or use backup codes → **MFA Verify** (Bearer) with the first code.

## Endpoints covered

- **Auth:** Register, Login, Refresh, Logout, Logout All, Forgot/Reset Password, MFA Setup/Verify/Disable/**Send OTP**/Challenge, Invite Accept
- **User — Me & Org:** Get Me, Update Me, Change Password, Get/Update Org, Get Org Stats
- **Users:** List, Invite, Invite Bulk, Get User, Update User, Deactivate User, Activity Summary
- **Teams:** List, Create, Update, Delete, Add Member, Remove Member
