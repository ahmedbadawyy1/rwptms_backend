# user-svc — API Reference

Gateway paths: **`/v1/users`**, **`/v1/teams`**, **`/v1/organizations`**, **`/v1/auth/me`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep doc: [docs/api/02-users.md](../../api/02-users.md)

Role legend: **E** employee · **M** manager+ (`manager`|`org_admin`) · **A** `org_admin`

---

## Current user

### GET `/users/me` (alias `/auth/me`)
| **Response `data`** | `{ id, email, firstName, lastName, avatarUrl?, timezone?, role, orgId }` |

### PATCH `/users/me` (alias `/auth/me`)
| **Body** | `{ firstName?, lastName?, timezone?, avatarUrl? }` |
| **Response `data`** | Updated user |

### Avatar
| Method | Path | Body | Response `data` |
|--------|------|------|-----------------|
| POST | `/auth/me/avatar` | multipart `file` (PNG/JPEG) | `{ avatarUrl }` |
| GET | `/auth/me/avatar` | — | image stream |
| DELETE | `/auth/me/avatar` | — | `{ removed: true }` |

---

## Organization — `/v1/organizations`

### GET `/organizations/me`
| **Response `data`** | `{ id, name, slug, timezone, logoUrl?, isActive }` |

### PATCH `/organizations/me`  · **A**
| **Body** | `{ name?, timezone?, logoUrl? }` |
| **Response `data`** | Updated org |

### GET `/organizations/me/stats`  · **M**
| **Response `data`** | `{ userCount, activeUsers, teamCount, ... }` |

---

## Users — `/v1/users`

### GET `/users`  · **M**
| **Query** | `page?`, `limit?`, `search?`, `role?`, `teamId?`, `isActive?` |
| **Response `data`** | `{ items: User[], total, page, limit }` |

### GET `/users/org-peers`
| **Query** | `search?` |
| **Response `data`** | `User[]` (minimal, for starting DMs) |

### POST `/users/invite`  · **M**
| **Body** | `{ email, role, firstName?, lastName?, teamIds? }` |
| **Response `data`** | `{ inviteId, email, expiresAt }` |

### POST `/users/invite-bulk`  · **M**
| **Body** | `{ invites: [{ email, role, ... }] }` |
| **Response `data`** | `{ created: number, failed: [] }` |

### POST `/users/:id/invite-resend`  · **M**
| **Response `data`** | `{ resent: true }` |

### DELETE `/users/:id/pending-invite`  · **M**
| **Response `data`** | `{ deleted: true }` |

### GET `/users/:id`
| **Response `data`** | User (same org) |

### GET `/users/:id/avatar` — image stream

### POST `/users/:id/avatar`  · **M** — multipart `file`

### PATCH `/users/:id`  · **M**
| **Body** | `{ role?, isActive?, firstName?, lastName? }` |
| **Response `data`** | Updated user |

### POST `/users/:id/deactivate` · **M** — `{ deactivated: true }`
### POST `/users/:id/activate` · **M** — `{ activated: true }`

### GET `/users/:id/activity-summary`  · **M**
| **Response `data`** | `{ lastActiveAt, sessionsToday, ... }` |

---

## Teams — `/v1/teams`

### GET `/teams`
| **Response `data`** | `Team[]` — `{ id, name, description?, memberCount?, leadUserId? }` |

### POST `/teams`  · **M**
| **Body** | `{ name, description?, leadUserId? }` |
| **Response `data`** | Created team |

### PATCH `/teams/:id`  · **M**
| **Body** | `{ name?, description?, leadUserId? }` |
| **Response `data`** | Updated team |

### DELETE `/teams/:id`  · **M** — `{ deleted: true }`

### POST `/teams/:id/members`  · **M**
| **Body** | `{ userId }` |
| **Response `data`** | Added member |

### DELETE `/teams/:id/members/:userId`  · **M** — `{ removed: true }`

---

## Frontend

- [../apps/user-svc/customer-portal.md](../apps/user-svc/customer-portal.md)
- Platform stats used by admin analytics: [platform-svc.md](./platform-svc.md)
