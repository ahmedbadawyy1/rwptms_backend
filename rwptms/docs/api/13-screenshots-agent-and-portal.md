# Screenshots — Agent upload & portal display

This guide is for **desktop agent** developers (capture → MinIO via API) and **web portal** developers (admin / manager / employee viewing screenshots).

For raw request/response shapes, see [Screenshots API](./07-screenshots.md). For shared wrappers (`IApiResponse`), see [Common types](./00-common-types.md).

---

## How storage and the API relate

| Layer | Role |
|--------|------|
| **MinIO / S3** | Stores WebP full image + WebP thumbnail under `screenshots/{orgId}/{userId}/{yyyy-mm-dd}/{uuid}.webp`. |
| **PostgreSQL (`screenshots` table)** | One row per capture with `id`, `user_id`, `organization_id`, `storage_path`, `thumbnail_path`, `status`, `captured_at`, etc. |
| **`GET /v1/screenshots`** | Reads **only** the database. Files in MinIO without a row **do not** appear. |

Normal path: **upload API** writes blobs to MinIO **and** inserts metadata. If you only have MinIO objects, org admins can run **`POST /v1/screenshots/reconcile-minio`** once (see [07-screenshots.md](./07-screenshots.md)).

---

# Part 1 — Desktop agent (upload after capture)

The agent should **not** talk to MinIO directly. Use the **gateway** with the same **Bearer JWT** you use for `/v1/agent/*`.

**Base URL:** `{API}/v1` (e.g. `https://api.example.com/v1`).  
**Auth:** `Authorization: Bearer <access_token>`.

### Prerequisites

1. **Active work session** — the user must be **checked in** (`POST /v1/time/checkin` or equivalent). Upload calls validate the session; without it you get `SESSION_NOT_ACTIVE` / 400.
2. **Org policy** — `screenshotsEnabled` should be true (see `GET /v1/agent/config` or org monitoring policy). If disabled: `SCREENSHOTS_DISABLED`.
3. **Interval** — server enforces a minimum time between uploads per user (from policy, default a few minutes). If too soon: `SCREENSHOT_INTERVAL` / 409.
4. **Image format** — send **PNG or JPEG** bytes; the gateway converts to **WebP** and uploads to MinIO.

### Endpoint

**`POST /v1/screenshots/upload`**

- **Content-Type:** `multipart/form-data`
- **File field name:** **`screenshot`** (required) — binary body of the capture.
- **Optional fields (form text):**
  - `capturedAt` — ISO 8601 datetime (defaults to “now” if omitted).
  - `windowTitle` — optional context string.
  - `checksum` — optional SHA-256 hex of the **original** file bytes; if present, server verifies it.

**Success:** `200` with `IApiResponse<Screenshot>` — includes `id`, paths, `capturedAt`, etc.

### Recommended client flow

1. User logs in → store `access_token` (and refresh as needed).
2. Ensure **checked in** and `workSessionId` known if you sync with `POST /v1/agent/session/sync`.
3. On screenshot timer (respect **`screenshotIntervalMins`** from `GET /v1/agent/config`):
   - Capture screen → encode as PNG or JPEG.
   - `POST` multipart to `/v1/screenshots/upload` with field **`screenshot`**.
4. On success, optional: refresh local UI or rely on portal polling.

### Example: cURL

```bash
curl -s -X POST "http://localhost:3000/v1/screenshots/upload" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -F "screenshot=@/path/to/capture.png" \
  -F "capturedAt=2026-03-25T12:00:00.000Z" \
  -F "windowTitle=My%20App"
```

### Example: pseudocode (any HTTP client)

```text
POST {API_BASE}/v1/screenshots/upload
Headers: Authorization: Bearer <access_token>
Body: multipart/form-data
  - screenshot: <binary PNG or JPEG>
  - capturedAt: optional ISO string
  - windowTitle: optional string
  - checksum: optional sha256 hex of file bytes
```

### Common errors

| Code / HTTP | Meaning |
|-------------|---------|
| `SESSION_NOT_ACTIVE` | Check in before uploading. |
| `SCREENSHOTS_DISABLED` | Org turned off screenshots. |
| `SCREENSHOT_INTERVAL` | Wait until the next allowed capture time. |
| `INVALID_FILE_TYPE` | Not PNG/JPEG. |
| `INVALID_CHECKSUM` | Provided checksum does not match file. |
| `401` | Missing or expired token. |

---

# Part 2 — Web portal (display for admin & employee)

**Base URL:** same as above (`VITE_API_BASE_URL` including `/v1` if your gateway is versioned that way).  
**Auth:** `Authorization: Bearer <access_token>`.

Monitoring policy (`GET /v1/monitoring/policy/me` or `GET /v1/admin/policy`) includes **`employeesCanViewOwn`** — that is a **product/UX flag** for whether employees may see their own gallery in the UI. **Listing permissions** are enforced by **JWT role** on the server (see below), not only by that flag.

### Step 1 — List screenshots

**`GET /v1/screenshots`**

| Role | Behavior |
|------|----------|
| **Employee** | Always **only their** screenshots. Query param **`userId` is ignored** (do not rely on it). |
| **Manager, org admin, super admin** | **All org screenshots** if **`userId` is omitted**. With **`userId=<uuid>`**, only that employee’s rows. |

**Useful query params:**

- `page`, `limit` — pagination.
- `startDate`, `endDate` — filter on `captured_at` (if your backend supports ISO dates as sent).
- `status` — `pending` or `uploaded` (case-insensitive). Omit to include both non-deleted.

**Response shape:**

```json
{
  "success": true,
  "data": {
    "data": [ /* Screenshot rows */ ],
    "total": 42,
    "page": 1,
    "limit": 20
  }
}
```

**Portal tips:**

- **Admin “all employees” grid:** `GET /v1/screenshots?page=1&limit=20` (no `userId`).
- **Admin filtered to one person:** `GET /v1/screenshots?userId=<employeeUuid>&page=1`.
- **Employee “my screenshots”:** `GET /v1/screenshots?page=1` (same endpoint; server scopes to current user).

### Step 2 — Full image or thumbnail URL

List rows include metadata but **not** a long-lived public URL. For display, call:

**`GET /v1/screenshots/:id`**

- Returns screenshot fields plus a **`signedUrl`** (time-limited URL for the full image). Use it as **`img src`** or open in a new tab.

**`GET /v1/screenshots/:id/thumbnail`**

- Returns `{ signedUrl, thumbnailPath }` — use **`signedUrl`** for grid thumbnails.

**Important:** Signed URLs expire; if the image fails to load, call **`GET`** again to refresh `signedUrl`.

### Example: React-style flow

```ts
// 1) List (employee: own only; admin: omit userId for everyone)
const listRes = await fetch(`${apiBase}/screenshots?page=1&limit=20`, {
  headers: { Authorization: `Bearer ${token}` },
});
const listJson = await listRes.json();
const items = listJson.data.data;

// 2) For one item, get a fresh signed URL
const id = items[0].id;
const detailRes = await fetch(`${apiBase}/screenshots/${id}`, {
  headers: { Authorization: `Bearer ${token}` },
});
const detail = (await detailRes.json()).data;
// <img src={detail.signedUrl} alt="" />
```

### Policy flag `employeesCanViewOwn` (portal UX)

- If **`false`**, you may hide the screenshots page (or self-view) for **employees** in the UI.
- **Admins / managers** should still use role-based screens (list all or by `userId`); this flag does **not** remove their server-side access.

### If the list is empty but MinIO has files

Run once (manager / org admin / super admin):

**`POST /v1/screenshots/reconcile-minio`**

Then list again. See [07-screenshots.md](./07-screenshots.md).

---

## Related docs

- [Screenshots API](./07-screenshots.md) — endpoint summary  
- [Agent API](./06-agent.md) — register, config, activity, heartbeat  
- [Time API](./05-time.md) — check-in / check-out (required for upload)  
- [Common types](./00-common-types.md) — `IApiResponse`, errors  
