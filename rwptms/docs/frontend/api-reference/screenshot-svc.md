# screenshot-svc — API Reference

Gateway path: **`/v1/screenshots`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/07-screenshots.md](../../api/07-screenshots.md) · [policy](../../api/21-screenshot-policy-frontend.md)

Role legend: **M** = `manager`|`org_admin`

---

### POST `/screenshots/upload`
| **Auth** | Bearer (agent/employee) |
| **Body** | multipart: `file`, `capturedAt`, `sessionId?`, `blurLevel?` |
| **Response `data`** | `{ id, thumbnailUrl, capturedAt }` |

### GET `/screenshots`
| **Role** | **M** (team) / self |
| **Query** | `userId?`, `date?`, `startDate?`, `endDate?`, `page?`, `limit?` |
| **Response `data`** | `{ items: Screenshot[], total, page, limit }` |

```typescript
Screenshot: { id, userId, capturedAt, thumbnailUrl, fullUrl?, blurLevel? }
```

### GET `/screenshots/serve`
| **Query** | signed params (`key`, `exp`, `sig`, `thumb?`) |
| **Response** | image stream (use directly in `<img src>`) |

### GET `/screenshots/:id`
| **Response `data`** | Screenshot detail + signed full URL |

### GET `/screenshots/:id/thumbnail`
| **Response `data`** | `{ thumbnailUrl }` |

### DELETE `/screenshots/:id`
| **Role** | **M** / owner |
| **Response `data`** | `{ deleted: true }` |

### POST `/screenshots/reconcile-minio`  · **M**
| **Body** | `{ date?, dryRun? }` |
| **Response `data`** | `{ reconciled, orphans }` — storage maintenance |

---

## Frontend

- [../apps/screenshot-svc/customer-portal.md](../apps/screenshot-svc/customer-portal.md)
- Capture cadence & blur come from [agent-svc.md](./agent-svc.md) `GET /v1/agent/config`
