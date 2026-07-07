# Webhooks integration guide

Third-party apps can receive real-time HTTP callbacks when events occur in a Taskio workspace.

## Authentication

Register webhooks via `POST /v1/notifications/webhooks` (JWT or API key with `webhooks:manage` scope).

Each delivery is signed with HMAC-SHA256 using your webhook secret:

```
X-RWPTMS-Event: session.checked_out
X-RWPTMS-Delivery: <uuid>
X-RWPTMS-Signature: sha256=<hex>
```

Verify in Node.js:

```javascript
const crypto = require('crypto');
function verify(secret, rawBody, signatureHeader) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signatureHeader));
}
```

## Retry semantics

Failed deliveries (non-2xx or network error) retry up to **5** times with exponential backoff. After the final failure the webhook is deactivated.

## Event catalog

| Event | Description |
|-------|-------------|
| `task.created` | New task created (`task_created` legacy alias supported) |
| `task.updated` | Task fields changed (`task_updated` legacy) |
| `session.checked_out` | Employee ended work session (`employee_checked_out` legacy) |
| `leave.approved` | Leave request approved (`leave_approved` legacy) |
| `meeting.ended` | Host ended a scheduled meeting (`meeting_ended` legacy) |

During a 90-day transition, subscriptions to legacy snake_case names still receive deliveries; both legacy and dot-notation headers may be sent when subscribed.

## Payload shape

All payloads are JSON `POST` bodies. Example `session.checked_out`:

```json
{
  "orgId": "…",
  "userId": "…",
  "sessionId": "…",
  "checkedOutAt": "2026-07-02T17:00:00.000Z"
}
```

## API keys

Create keys at `POST /v1/integrations/api-keys`. Use `Authorization: Bearer tk_live_…` on:

- `GET /v1/tasks?projectId=…` — scope `tasks:read`
- `POST /v1/tasks` — scope `tasks:write`
- `GET /v1/projects` — scope `projects:read`
- Webhook CRUD — scope `webhooks:manage`

Requires the `integrations.api` plan feature.

## Public OpenAPI

Integration endpoints are documented at `GET /api/public/openapi.json`.
