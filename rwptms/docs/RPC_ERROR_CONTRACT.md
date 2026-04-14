# RPC / NATS error contract (JP-003)

Services that respond over NATS should return **structured errors** so gateways and clients can map them to HTTP without string parsing.

## Recommended shape

```json
{
  "code": "NOT_FOUND",
  "message": "Issue not found",
  "details": {}
}
```

| Field | Required | Description |
|--------|----------|-------------|
| `code` | Yes | Stable machine-readable code (e.g. `NOT_FOUND`, `VALIDATION_ERROR`, `FORBIDDEN`). |
| `message` | Yes | Human-readable summary. |
| `details` | No | Optional structured context (field errors, ids, etc.). |

## Gateway mapping (typical)

| `code` | HTTP status |
|--------|-------------|
| `NOT_FOUND` | 404 |
| `VALIDATION_ERROR` / `BAD_REQUEST` | 400 |
| `FORBIDDEN` / `ACCESS_DENIED` | 403 |
| `INVALID_STATE_TRANSITION` | 422 |
| `UNAUTHORIZED` | 401 |
| `CONFLICT` | 409 |
| Unknown / missing | 502 (bad gateway) or 500 |

## Client behavior

- Prefer **branching on `code`** for UI and retries.
- Use `message` for toasts or logs only.
- Do not rely on substring matching of `message` across versions.
- For board drag/drop, always handle at least:
  - `FORBIDDEN` (permissions or completed-sprint board lock)
  - `INVALID_STATE_TRANSITION` (workflow rule)
  - `VALIDATION_ERROR` (bad column/status/sprint payload)

## Implementation note

Not every handler in the codebase returns this shape yet; new and changed RPC handlers should adopt it consistently.
