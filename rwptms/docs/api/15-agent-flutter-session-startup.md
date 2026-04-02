# Flutter desktop agent — session state after login

This document explains how the **Flutter desktop agent** should decide whether the main button is **Check in** or **Check out** after login.

Problem this fixes: if the agent always shows **Check in** after login, users can accidentally try to check in again even when they already have an open session.

Paths below are relative to **`{API_BASE}/v1`** (e.g. `http://localhost:3000/v1`).  
All calls require `Authorization: Bearer <access_token>`.

If the agent runs on a different device than the backend, do **not** use `localhost`. Use the backend machine’s **LAN IP / DNS name**, for example: `http://192.168.1.10:3000/v1`.

---

## What “active session” means

In this backend, a work session is considered **active** if:

- `status` is **`active`** or **`on_break`**, and
- `checkedOutAt` is `null`

Possible session statuses are: `active` \| `on_break` \| `completed`.

---

## Startup flow (after login)

### 1) Login and store token

`POST /auth/login` → store `access_token` (and refresh token if you use refresh).

If your API base already includes `/v1` (recommended), the full URL is `{API_BASE}/v1/auth/login`.

### 2) Load current user (timezone)

`GET /auth/me` → read `user.timezone` (example: `Asia/Dubai`).

You’ll use the timezone only to compute “today” as `YYYY-MM-DD` for `GET /time/sessions`.

### 3) Fetch today’s sessions and derive state

Call:

`GET /time/sessions?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&page=1&limit=50`

Example:

```http
GET /v1/time/sessions?startDate=2026-03-25&endDate=2026-03-25&page=1&limit=50
Authorization: Bearer <access_token>
```

The API returns sessions ordered “most recent first”. Derive:

- If the **first** session has `status` in `{ active, on_break }` (or `checkedOutAt === null`), then the user is **checked in** → show **Check out** button.
- Otherwise → show **Check in** button.

### 4) Optional: fast endpoint (no list)

If you don’t need session history, you can call:

`GET /time/session/validate`

Response data shape:

```ts
{ active: boolean; sessionId: string | null; userId: string; orgId?: string }
```

If `active === true` → show **Check out**. If `false` → show **Check in**.

Notes:
- This endpoint uses server “today” (UTC) internally, so it’s best used as a **quick UI toggle**, while `GET /time/sessions` remains the source of truth for “today in user timezone”.

---

## Portal check-in → agent sync (must not double check-in)

If the user **checked in from the portal** and then opens the desktop agent:

- The agent must **sync session state first** (prefer `GET /time/session/validate`, otherwise `GET /time/sessions` for today).
- If the server indicates an **active** session, the agent must:
  - Show **Check out** (not Check in)
  - Adopt the existing server session id for monitoring/sync
- The agent must **not** call `POST /time/checkin` in this case.

---

## Button actions

### Check in

`POST /time/checkin` (body `{}` or empty)

On success: switch UI to **Check out**.

If server returns **409** with code **`ACTIVE_SESSION_EXISTS`**:

- Do **not** show an error dialog as “something is wrong”.
- Just refetch `GET /time/sessions` (or `GET /time/session/validate`) and set the UI to **Check out**.

### Check out

`POST /time/checkout` (empty body)

On success: switch UI to **Check in**.

If server returns code **`ALREADY_CHECKED_OUT`**:

- Refetch sessions and show **Check in**.

---

## Recommended local state (simple)

Keep these values in memory (and persist if you want):

- `accessToken`
- `userTimezone` (from `/auth/me`)
- `activeSessionId` (optional; can come from `/time/session/validate` or from the latest session row)
- `isCheckedIn` (derived)

Text flow:

```text
LOGIN -> GET /auth/me -> compute today in timezone -> GET /time/sessions(today)
  -> if latest.status in {active,on_break}: show CHECKOUT
  -> else: show CHECKIN
```

---

## Common mistakes (why the UI gets stuck on “Check in”)

- Calling `/time/checkin` immediately after login without checking current sessions.
- Using a cached `isCheckedIn` flag from a previous day/session without refetching.
- Fetching sessions without `startDate`/`endDate`, then incorrectly picking an older completed session.
- Treating empty list as “must check in” even when the backend has an open session from a different date (rare; checkin is blocked by `ACTIVE_SESSION_EXISTS` anyway).

---

## Related docs

- [Time API](./05-time.md)
- [Work Session portal](./14-work-session-portal.md) (same “derive current session from /time/sessions” logic)
- [Agent API](./06-agent.md)
- [Desktop agent APIs & runtime flow](./23-desktop-agent-apis-and-runtime-flow.md)
