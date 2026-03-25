# Work Session page — API contract (portal)

This document matches how the **Work Session** screen in the portal is wired: paths are relative to **`VITE_API_BASE_URL`** (usually ending in **`/v1`**). Every call uses **`Authorization: Bearer <access_token>`** (e.g. axios interceptor).

For field-level request/response models, see [Time API](./05-time.md). For shared wrappers, see [Common types](./00-common-types.md). Shell user context: [Auth](./01-auth.md) (`GET /v1/auth/me`).

---

## Shell / user (required for the app, not specific to this page)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/auth/me` | Current user (sidebar, role, timezone used with summary/timeline). |

Full URL example: `{VITE_API_BASE_URL}/auth/me` → if base is `http://localhost:3000/v1`, use `http://localhost:3000/v1/auth/me`.

---

## Current session & check-in / check-out / breaks

There is **no** `GET /sessions/current`. The UI treats **today’s current session** as the **most recent** row from **`GET /time/sessions`** for **today** whose `status` is **`active`** or **`on_break`**. If the latest row is **`completed`**, the user is treated as **checked out**.

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/time/sessions` | Query: **`startDate`**, **`endDate`**, **`page`**, **`limit`**. Returns `WorkSession[]` with pagination **`meta`**. Used to derive “am I checked in?” and to **poll every ~30s** while authenticated. |
| POST | `/time/checkin` | Body: `{}`. Starts a work session. On **`ACTIVE_SESSION_EXISTS`**, refetch sessions (UI already handles this). |
| POST | `/time/checkout` | Body: none. Ends the open session. |
| POST | `/time/break/start` | Body: `{ "breakType": "short_break" \| "lunch_break" \| "other" }`. Response includes **`session`** and **`break`**. |
| POST | `/time/break/end` | Body: none. Response: **`{ session, break }`**. |

**Live timer** on the screen is driven in the **browser** from **`checkedInAt`** plus a **1s interval** (client store), **not** from a streaming clock API. **Polling** refetches **`GET /time/sessions`** on the same interval you use elsewhere (e.g. 30s).

### Example: sessions for today

```http
GET /v1/time/sessions?startDate=2026-03-25&endDate=2026-03-25&page=1&limit=50
```

---

## Socket.IO (optional)

Elsewhere in the app, events such as **`employee:checkin`** / **`employee:checkout`** can refresh the current user’s session in the store. The Work Session page does **not** rely on a separate metrics stream for this view.

---

## Today’s summary (e.g. right column)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/time/summary/today` | Query: optional **`timezone`**. Returns totals: **`totalSecs`**, **`activeSecs`**, **`idleSecs`**, **`productivityPct`**, **`sessionCount`**, **`completedSessionCount`**, etc. |

---

## Today’s timeline

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/time/timeline` | Query: **`date=YYYY-MM-DD`** (today). Returns **`{ workSession, items }`** where each **`items[]`** has **`type`**: `work_session` \| `break` \| `task_session`, plus **`start`**, optional **`end`**, **`data`**. |

**When to call:** only when a session exists (e.g. `enabled: !!session` on the page).

**Alternative:** `GET /v1/time/timeline?workSessionId=<uuid>` if you already have the session id from the sessions list.

**Frontend mapping:** if your types expect `sessions` / `taskSessions` / `breaks`, **split `items`** by `type` (or map `workSession` + `items` into that shape).

---

## Today’s sessions list

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/time/sessions` | Same as above, with **`startDate`** / **`endDate`** = today, **`page`**, **`limit`** (e.g. 50), to render **all sessions for the day**. |

---

## Break history (today)

| Method | Path | Purpose |
|--------|------|---------|
| GET | `/time/breaks` | Query: **`date`**, **`page`**, **`limit`**. Returns break rows with **`meta`**. If empty, the UI may fall back to **`items`** where **`type === 'break'`** from **`GET /time/timeline`**. |

---

## “Active task” block

On this page the block is often **static copy + link** to **My Tasks**. The Work Session page **does not** call `GET /tasks/active` or task-timer endpoints by default. To wire an active task or timer, use the task/time APIs (e.g. `POST /v1/time/task/:taskId/start` and related routes in [Time API](./05-time.md)).

---

## Backend checklist (minimal)

1. **`GET /v1/time/sessions`** — list + pagination; correct **`status`**, **`checkedInAt`**, **`checkedOutAt`**, **`activeSecs`**, **`idleSecs`**, **`productivityPct`**, **`totalSecs`** when checkout has run.
2. **`POST /v1/time/checkin`**, **`POST /v1/time/checkout`**, **`POST /v1/time/break/start`**, **`POST /v1/time/break/end`**.
3. **`GET /v1/time/summary/today`** — optional **`timezone`** query.
4. **`GET /v1/time/timeline`** — **`date=`** and/or **`workSessionId=`**; response **`workSession` + `items`**.
5. **`GET /v1/time/breaks`** — today’s break list with **`date`**, **`page`**, **`limit`**.
6. Return **`ACTIVE_SESSION_EXISTS`** when check-in violates “one open session” rules (portal refetches).

If the gateway uses a **`/v1`** prefix, set **`VITE_API_BASE_URL`** to include **`/v1`** so paths above resolve correctly.

---

## Related docs

- [Time API](./05-time.md) — full time endpoints  
- [Auth](./01-auth.md) — `GET /v1/auth/me`  
- [Agent](./06-agent.md) — heartbeat / activity (separate from this page)  
