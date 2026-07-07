# admin-svc — API Reference

Gateway paths: **`/v1/admin`**, **`/v1/monitoring`**, **`/v1/app-classifications`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep doc: [docs/api/10-admin.md](../../api/10-admin.md)

Role legend: **M** = `manager`|`org_admin` · **A** = `org_admin`

---

## Org policy — `/v1/admin`

### GET `/admin/policy`
| **Response `data`** | Org policy (screenshots, monitoring, time rules) |

### PATCH `/admin/policy`  · **A**
| **Body** | Policy fields (screenshot interval, blur, monitoring toggles, ...) |
| **Response `data`** | Updated policy |

### GET `/admin/policy/acknowledgements`  · **M**
| **Response `data`** | `{ items: [{ userId, acknowledgedAt }] }` |

---

## Audit logs — `/v1/admin`

### GET `/admin/audit-logs`  · **M**
| **Query** | `page?`, `limit?`, `userId?`, `action?`, `startDate?`, `endDate?` |
| **Response `data`** | `{ items: AuditLog[], total, page, limit }` |

```typescript
AuditLog: { id, actorUserId, action, resourceType?, resourceId?,
  changes?: Record<string,unknown>, ip?, createdAt }
```

### GET `/admin/audit-logs/export`  · **A**
| **Response `data`** | JSON bundle (max 10k rows) |

### GET `/admin/audit-logs/:id`  · **M**
| **Response `data`** | Single audit log |

---

## Agent installations — `/v1/admin`

### GET `/admin/agents`  · **M**
| **Query** | `userId?`, `status?` |
| **Response `data`** | `{ items: AgentInstall[] }` — `{ id, userId, deviceId, os, appVersion, lastSeenAt, status }` |

### POST `/admin/agents/:id/deregister`  · **M**
| **Response `data`** | `{ deregistered: true }` |

---

## Monitoring — `/v1/monitoring`

### GET `/monitoring/policy/me`
| **Response `data`** | Effective monitoring policy for current user (alias of `/admin/policy`) |

---

## App classifications — `/v1/app-classifications`

Categorize apps/URLs as productive / neutral / unproductive.

### GET `/app-classifications`
| **Query** | `category?`, `search?` |
| **Response `data`** | `Rule[]` — `{ id, appName, category, productive }` |

### POST `/app-classifications`  · **M**
| **Body** | `{ appName, category, productive? }` |
| **Response `data`** | Created rule |

### POST `/app-classifications/bulk`  · **M**
| **Body** | `{ rules: [{ appName, category, productive? }] }` |
| **Response `data`** | `{ upserted: number }` |

### PUT `/app-classifications/:id`  · **M**
| **Body** | `{ category?, productive? }` |
| **Response `data`** | Updated rule |

### DELETE `/app-classifications/:id`  · **M** — `{ deleted: true }`

---

## Platform (company admin)

Cross-tenant org management, provisioning, stats and audit are on the **platform plane** — see [platform-svc.md](./platform-svc.md) and [platform-admin-api.md](./platform-admin-api.md). Legacy `/v1/super-admin/*` routes are deprecated aliases.

---

## Frontend

- [../apps/admin-svc/customer-portal.md](../apps/admin-svc/customer-portal.md)
- [../apps/admin-svc/platform-admin-portal.md](../apps/admin-svc/platform-admin-portal.md)
