# Notifications API — Request & Response Models

Base path: **`/v1/notifications`**. **Auth:** Bearer required.

---

## GET /v1/notifications/unread-count

**Response:** `IApiResponse<{ count: number }>`

---

## GET /v1/notifications

**Query:** `PaginationQuery`, `unreadOnly?: boolean`

**Response:** `IApiResponse<Notification[]>` with `meta`  
e.g. `[{ id, userId, type, title, body, readAt, createdAt, data? }, ...]`

---

## PATCH /v1/notifications/:id/read

**Request body:** none.

**Response:** `IApiResponse<Notification>`

---

## POST /v1/notifications/mark-all-read

**Request body:** none.

**Response:** `IApiResponse<{ updated: number }>`

---

## DELETE /v1/notifications/:id

**Response:** `IApiResponse<{ deleted: boolean }>`

---

## GET /v1/notifications/preferences

**Response:** `IApiResponse<NotificationPreference>`  
e.g. `{ emailEnabled, pushEnabled, types: Record<string, boolean> }`

---

## PATCH /v1/notifications/preferences

**Request body:** `{ emailEnabled?: boolean; pushEnabled?: boolean; types?: Record<string, boolean> }`

**Response:** `IApiResponse<NotificationPreference>`

---

## Webhooks (org admin)

**GET /v1/notifications/webhooks** — **Response:** `IApiResponse<Webhook[]>` with `meta`

**POST /v1/notifications/webhooks** — **Request:** `{ url: string; events?: string[]; secret?: string }`  
**Response:** `IApiResponse<Webhook>`

**PATCH /v1/notifications/webhooks/:id** — **Request:** `{ url?, events?, secret?, enabled? }`  
**Response:** `IApiResponse<Webhook>`

**DELETE /v1/notifications/webhooks/:id** — **Response:** `IApiResponse<{ deleted: boolean }>`

**POST /v1/notifications/webhooks/:id/test** — **Response:** `IApiResponse<{ delivered: boolean }>`
