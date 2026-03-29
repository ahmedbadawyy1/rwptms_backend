# Screenshots API — Request & Response Models

Base path: **`/v1/screenshots`**. **Auth:** Bearer required.

**Guides:** [Agent upload & portal display](./13-screenshots-agent-and-portal.md) — step-by-step for desktop agent and web UI. **Org policy (who can enable screenshots, PATCH/GET):** [21-screenshot-policy-frontend.md](./21-screenshot-policy-frontend.md).

**Listing vs MinIO:** `GET /v1/screenshots` returns rows from the **`screenshots` PostgreSQL table** (screenshot-svc), filtered by your JWT **`organizationId`** (and optional `userId`, dates, `status`). Objects that exist only in the MinIO/S3 bucket—manual uploads, failed metadata writes, or a different org prefix—**do not appear** until a matching database row exists. Normal flow: client uploads via the API → gateway writes blobs to MinIO → `UPLOAD_METADATA` inserts the row.

**Orphans in MinIO:** If you already have files under `screenshots/{orgId}/{userId}/{yyyy-mm-dd}/{uuid}.webp` but the API list is empty, run **`POST /v1/screenshots/reconcile-minio`** once (manager / org admin / super admin, Bearer token). That scans the bucket for your org and inserts missing rows. **screenshot-svc** must have the same **`MINIO_*` / `S3_*`** settings as the gateway so it can call `ListObjects`.

---

## POST /v1/screenshots/upload

**Content-Type:** `multipart/form-data`.  
**Body:** field **`screenshot`** (binary PNG or JPEG), optional text fields `capturedAt`, `windowTitle`, `checksum`.

**Response:** `IApiResponse<Screenshot>`  
e.g. `{ id, userId, sessionId, capturedAt, storageKey, thumbnailKey, ... }`

---

## GET /v1/screenshots/:id

**Response:** `IApiResponse<Screenshot & { signedUrl?: string }>` — use **`signedUrl`** as the image URL (expires; refetch to refresh).

---

## GET /v1/screenshots

**Query:** `userId?`, `startDate?`, `endDate?`, `status?` (`pending` \| `uploaded`), `page?`, `limit?`

**Roles:**

- **Employee:** always sees **only their own** screenshots (`userId` query is ignored).
- **Manager, org admin, super admin:** sees **all screenshots in the organization**. Optional `userId` filters to one employee; omit it for everyone in the org.

**Response:** `IApiResponse<{ data: Screenshot[]; total; page; limit }>` — list is scoped to **`orgId` from the JWT**; rows for other orgs never appear even if keys exist in MinIO under another prefix.

### Employee portal — “my screenshots”

Use the **same** `GET /v1/screenshots` endpoint as admins; the server scopes by **JWT role**:

1. **Auth:** every call uses `Authorization: Bearer <access_token>` (employee session after login).
2. **List:** `GET /v1/screenshots?page=1&limit=20`  
   Optional: `startDate`, `endDate`, `status=uploaded` (or `pending`).  
   For **employee** role, the list is always **only the current user**. Omit `userId`, or pass `userId=<your own user id>` if the UI always sends it; **`userId` pointing at another user** returns **403** with code **`SCREENSHOTS_SCOPE`**.
3. **Thumbnails / full image:** For each row `id`, either:
   - `GET /v1/screenshots/:id/thumbnail` → use `data.signedUrl` in `<img src>`, or  
   - `GET /v1/screenshots/:id` → use `data.signedUrl` for the full image.  
   Signed URLs **expire**; refetch the detail endpoint if the image fails to load.
4. **Policy (UX only):** `GET /v1/monitoring/policy/me` (or `GET /v1/admin/policy` for admins) includes **`employeesCanViewOwn`**. If `false`, you may hide the screenshots page for employees in the UI; **listing is still enforced server-side by role** (employees never see others’ screenshots).

Step-by-step UI notes: [Screenshots — Agent & portal](./13-screenshots-agent-and-portal.md) (Part 2 — Web portal).

---

## GET /v1/screenshots/:id/thumbnail

**Response:** `IApiResponse<{ signedUrl?: string; thumbnailPath?: string }>` — use **`signedUrl`** for `<img src>`.

---

## DELETE /v1/screenshots/:id

**Response:** `IApiResponse<{ deleted: boolean }>`

---

## POST /v1/screenshots/reconcile-minio

**Auth:** Bearer. **Roles:** manager, org_admin, super_admin.

Scans MinIO for `screenshots/{orgId}/…` and inserts missing PostgreSQL rows. **Body:** none.

**Response:** `IApiResponse<{ scannedKeys, inserted, skippedExisting, skippedNotMatched, skippedNotMember }>`
