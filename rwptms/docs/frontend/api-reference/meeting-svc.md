# meeting-svc — API Reference

Gateway paths: **`/v1/meetings`**, **`/v1/public/meetings`**
Auth: Bearer workspace JWT (except public join). Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/30-meetings.md](../../api/30-meetings.md) · [frontend integration](../../api/31-meetings-frontend-integration.md)

---

## Meetings — `/v1/meetings`

### POST `/meetings`
| **Body** | `{ title, startAt, endAt?, participantIds?, description?, passcodeRequired? }` |
| **Response `data`** | Created meeting |

```typescript
Meeting: { id, title, hostId, startAt, endAt?, joinToken, passcode?,
  status: 'scheduled'|'live'|'ended', participants?, recordingUrl? }
```

### GET `/meetings`
| **Query** | `from?`, `to?`, `status?` |
| **Response `data`** | `{ items: Meeting[], total }` |

### GET `/meetings/:id`
| **Response `data`** | Meeting detail + participants |

### PATCH `/meetings/:id`
| **Body** | `{ title?, startAt?, endAt?, description? }` |
| **Response `data`** | Updated meeting |

### PATCH `/meetings/:id/links`
| **Body** | `{ recordingUrl?, notesUrl?, transcript? }` |
| **Response `data`** | Updated meeting |

### DELETE `/meetings/:id` — cancel meeting

---

## Participants

### POST `/meetings/:id/participants`
| **Body** | `{ userIds: string[] }` or `{ emails: string[] }` |
| **Response `data`** | Updated participant list |

### DELETE `/meetings/:id/participants/:participantId` — remove invite

### POST `/meetings/:id/regenerate-passcode`
| **Response `data`** | `{ passcode }` |

---

## Live session

### POST `/meetings/:id/join`
| **Body** | `{ passcode? }` |
| **Response `data`** | `{ livekitUrl, token, meeting }` |

### POST `/meetings/:id/leave` — leave meeting
### POST `/meetings/:id/end` — end for everyone (host)

---

## Public (guest) — `/v1/public/meetings`

### GET `/public/meetings/:joinToken`  · **no auth**
| **Response `data`** | `{ title, hostName, startAt, passcodeRequired }` |

### POST `/public/meetings/:joinToken/join`  · **no auth**
| **Body** | `{ displayName, passcode? }` |
| **Response `data`** | `{ livekitUrl, token }` |

---

## Frontend

- [../apps/meeting-svc/customer-portal.md](../apps/meeting-svc/customer-portal.md)
