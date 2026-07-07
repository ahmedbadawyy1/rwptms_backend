# support-svc — API Reference

Gateway paths: **`/v1/support`** (customer), **`/v1/platform/support`** (operator queue)
Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep doc: [docs/api/38-usage-quotas-support-billing.md](../../api/38-usage-quotas-support-billing.md)

---

## Shared shapes

```typescript
Ticket: {
  id, orgId, submitterUserId, assignedOperatorId: string|null,
  subject, category: 'billing'|'technical'|'account'|'other',
  priority: 'low'|'normal'|'high'|'urgent',
  status: 'open'|'in_progress'|'waiting_customer'|'resolved'|'closed',
  createdAt, updatedAt, resolvedAt: string|null, messages?: Message[]
}
Message: { id, authorType: 'customer'|'operator', authorId, body, createdAt }
```

---

## Customer — `/v1/support`

### POST `/support/tickets`  · `org_admin`
| **Body** | `{ subject (≥3), body (≥10), category?, priority? }` |
| **Response `data`** | Created ticket |

### GET `/support/tickets`  · any role
| **Query** | `status?`, `page?` |
| **Response `data`** | `{ items: Ticket[], total, page, limit }` — own org only |

### GET `/support/tickets/:id`  · any role
| **Response `data`** | Ticket + `messages[]` |

### POST `/support/tickets/:id/messages`  · `org_admin`
| **Body** | `{ body }` |
| **Response `data`** | Created message |

---

## Operator queue — `/v1/platform/support`  · `platform_support`+

| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| GET | `/platform/support/tickets` | `?status=&page=` | `{ items, total, page, limit }` cross-tenant |
| GET | `/platform/support/tickets/:id` | — | Ticket + thread |
| POST | `/platform/support/tickets/:id/messages` | `{ body, operatorId }` | Operator reply |
| PATCH | `/platform/support/tickets/:id/status` | `{ status }` | Updated ticket |
| PATCH | `/platform/support/tickets/:id/assign` | `{ operatorId }` | Assigned ticket |

Full details: [platform-admin-api.md](./platform-admin-api.md#support--v1platformsupport).

---

## Frontend

- [../apps/support-svc/customer-portal.md](../apps/support-svc/customer-portal.md)
- [../apps/support-svc/platform-admin-portal.md](../apps/support-svc/platform-admin-portal.md)
