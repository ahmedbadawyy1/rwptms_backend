# notif-svc — API Reference

Gateway path: **`/v1/notifications`** (in-app notifications + outbound webhooks)
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/09-notifications.md](../../api/09-notifications.md) · [webhooks](../../api/39-webhooks-integration-guide.md)

---

## Notifications

### GET `/notifications`
| **Query** | `page?`, `limit?`, `unreadOnly?` |
| **Response `data`** | `{ items: Notification[], total }` |

```typescript
Notification: { id, type, title, body?, read, dismissedAt?: string|null,
  data?: Record<string,unknown>, createdAt }
```

### GET `/notifications/unread-count`
| **Response `data`** | `{ count: number }` |

### PATCH `/notifications/:id/read` — mark read → updated notification
### POST `/notifications/mark-all-read` — `{ marked: number }`
### PATCH `/notifications/:id/dismiss` — dismiss → updated notification

---

## Preferences

### GET `/notifications/preferences`
| **Response `data`** | `{ channels: { email, inApp, push }, types: Record<string,bool> }` |

### PATCH `/notifications/preferences`
| **Body** | Partial preferences |
| **Response `data`** | Updated preferences |

---

## Webhooks (org_admin)

### GET `/notifications/webhooks`
| **Response `data`** | `Webhook[]` — `{ id, url, events[], active, secretSet }` |

### POST `/notifications/webhooks`
| **Body** | `{ url, events: string[], secret? }` |
| **Response `data`** | Created webhook |

### PATCH `/notifications/webhooks/:id`
| **Body** | `{ url?, events?, active? }` |
| **Response `data`** | Updated webhook |

### POST `/notifications/webhooks/:id/test`
| **Response `data`** | `{ delivered, statusCode }` |

### DELETE `/notifications/webhooks/:id` — `{ deleted: true }`

### GET `/notifications/webhooks/:id/deliveries`
| **Query** | `page?` |
| **Response `data`** | `{ items: Delivery[], total }` — `{ id, event, statusCode, success, attemptedAt }` |

### POST `/notifications/deliveries/:id/retry`
| **Response `data`** | `{ retried: true, statusCode }` |

---

## Real-time

In-app notifications also arrive live over WebSocket (`notification.created`). See [ws-gateway.md](./ws-gateway.md).

---

## Frontend

- [../apps/notif-svc/customer-portal.md](../apps/notif-svc/customer-portal.md)
