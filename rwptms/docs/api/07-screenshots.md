# Screenshots API — Request & Response Models

Base path: **`/v1/screenshots`**. **Auth:** Bearer required.

---

## POST /v1/screenshots/upload

**Content-Type:** `multipart/form-data`.  
**Body:** `file` (image file), optional metadata fields.

**Response:** `IApiResponse<Screenshot>`  
e.g. `{ id, userId, sessionId, capturedAt, storageKey, thumbnailKey, ... }`

---

## GET /v1/screenshots/:id

**Response:** `IApiResponse<Screenshot>` or redirect/signed URL for image.

---

## GET /v1/screenshots

**Query:** `sessionId?`, `userId?`, `startDate?`, `endDate?`, `page?`, `limit?`

**Response:** `IApiResponse<Screenshot[]>` with `meta`

---

## GET /v1/screenshots/:id/thumbnail

**Response:** redirect or blob for thumbnail image.

---

## DELETE /v1/screenshots/:id

**Response:** `IApiResponse<{ deleted: boolean }>`
