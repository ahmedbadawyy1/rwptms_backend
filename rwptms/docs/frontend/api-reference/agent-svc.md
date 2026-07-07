# agent-svc — API Reference

Gateway paths: **`/v1/agent`** (desktop app), **`/v1/activity`** (activity streams)
Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/06-agent.md](../../api/06-agent.md) · [Flutter startup](../../api/15-agent-flutter-session-startup.md) · [runtime flow](../../api/23-desktop-agent-apis-and-runtime-flow.md)

Role legend: **E** employee · **M** manager+

---

## Desktop agent — `/v1/agent`

**Auth:** Bearer workspace JWT (employee).

### POST `/agent/register`
| **Body** | `{ deviceId, os, hostname?, appVersion }` |
| **Response `data`** | `{ agentId, registered: true }` |

### GET `/agent/config`
| **Response `data`** | `{ screenshotIntervalSec, blurLevel, monitoredApps?, policies }` |

### POST `/agent/session/sync`
| **Body** | `{ agentId, localState }` |
| **Response `data`** | `{ sessionId, serverState, actions[] }` |

### POST `/agent/activity/batch`
| **Body** | `{ agentId, events: ActivityEvent[] }` |
| **Response `data`** | `{ accepted: number }` |

```typescript
ActivityEvent: { app, title?, category?, startedAt, durationSeconds, idle? }
```

### POST `/agent/activity/heartbeat`
| **Body** | `{ agentId, activeWindow?, idleSeconds? }` |
| **Response `data`** | `{ ok: true }` — 30-second live ping |

---

## Activity streams — `/v1/activity`

**Auth:** Bearer. Manager routes see team; employee routes see self.

### GET `/activity`  · **M**
| **Query** | `userId?`, `date?`, `startDate?`, `endDate?`, `page?` |
| **Response `data`** | `{ items: ActivityLog[], total }` |

### GET `/activity/me/today`  · **E**
| **Response `data`** | `{ events: ActivityEvent[], lastSeenAt }` |

### GET `/activity/me/apps`  · **E**
| **Query** | `startDate?`, `endDate?` |
| **Response `data`** | `{ apps: [{ app, category, totalSeconds }] }` |

### GET `/activity/:userId/today`  · **M**
| **Response `data`** | Live stream for one employee |

### GET `/activity/:userId/apps`  · **M**
| **Query** | `startDate?`, `endDate?` |
| **Response `data`** | App usage breakdown |

---

## Platform (company admin)

Publishing new agent versions is an operator action:
`POST /v1/platform/agent-versions` — see [platform-svc.md](./platform-svc.md).

Latest version download for the portal download page:
`GET /v1/agent/versions/latest` → `{ version, downloadUrl, releaseNotes?, publishedAt }`.

---

## Frontend

- [../apps/agent-svc/customer-portal.md](../apps/agent-svc/customer-portal.md)
- App categorization rules: [admin-svc.md](./admin-svc.md) (`/v1/app-classifications`)
