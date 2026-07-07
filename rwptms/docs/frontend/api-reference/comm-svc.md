# comm-svc — API Reference

Gateway paths: **`/v1/channels`**, **`/v1/messages`**, **`/v1/voice`**
Auth: Bearer workspace JWT. Envelope: [../05-API-REQUEST-RESPONSE-GUIDE.md](../05-API-REQUEST-RESPONSE-GUIDE.md)

Deep docs: [docs/api/25-communication-system.md](../../api/25-communication-system.md) · [channels & voice](../../api/27-communication-channels-and-voice-howto.md) · [Discord-like voice](../../api/28-communication-discord-like-voice-and-sidebar.md)

Role legend: **M** = `manager`|`org_admin`

---

## Channels — `/v1/channels`

### GET `/channels`
| **Response `data`** | `Channel[]` — `{ id, name, type, unreadCount, muted, memberCount }` |

### POST `/channels`  · **M**
| **Body** | `{ name, description?, memberIds?, private? }` |
| **Response `data`** | Created channel |

### GET `/channels/:id`
| **Response `data`** | Channel + members |

### PUT `/channels/:id`  · **M**
| **Body** | `{ name?, description? }` |
| **Response `data`** | Updated channel |

### DELETE `/channels/:id`  · **A** — archive channel

### POST `/channels/:id/members`  · **M** — `{ userId }`
### DELETE `/channels/:id/members/:targetUserId`  · **M**

### POST `/channels/:id/read` — mark channel read
### PUT `/channels/:id/mute` — `{ muted: boolean }`
### GET `/channels/:id/pinned` — pinned messages
### GET `/channels/dm/:targetUserId` — get/create DM channel

---

## Messages — `/v1/messages`, `/v1/channels/:id/messages`

### GET `/channels/:id/messages`
| **Query** | `cursor?`, `limit?` |
| **Response `data`** | `{ items: Message[], nextCursor?: string|null }` |

```typescript
Message: { id, channelId, authorId, body, attachments?, reactions?,
  parentId?: string|null, pinned, editedAt?: string|null, createdAt }
```

### POST `/channels/:id/messages`
| **Body** | `{ body, parentId?, attachments? }` |
| **Response `data`** | Created message |

### POST `/channels/:id/messages/upload`
| **Body** | multipart `file` + `body?` |
| **Response `data`** | Message with attachment |

### GET `/messages/:messageId/attachments/:attachmentId/download` — file stream

### GET `/messages/:id/replies` — thread replies
### GET `/messages/search` — `?q=` across accessible channels

### PUT `/messages/:id` — `{ body }` edit own
### DELETE `/messages/:id` — own or manager
### POST `/messages/:id/reactions` — `{ emoji }` (toggle)
### POST `/messages/:id/pin` · DELETE `/messages/:id/pin`  · **M**

---

## Voice — `/v1/voice`, `/v1/channels/:id/voice`

Backed by LiveKit; server returns join tokens.

### POST `/channels/:id/voice`  — create voice room in channel
### GET `/channels/:id/voice` — list active rooms

### POST `/voice/:roomId/join`
| **Response `data`** | `{ livekitUrl, token }` — connect LiveKit client |

### POST `/voice/:roomId/leave` — leave room
### DELETE `/voice/:roomId`  · **M** — end room
### GET `/voice/:roomId/participants` — current participants
### POST `/voice/:roomId/mute/:targetId`  · **M** — force mute
### POST `/voice/:roomId/diagnostics` — client diagnostics
### GET `/voice/activity` — where users are currently in voice
### POST `/voice/leave-all` — leave all rooms (cleanup)
### POST `/voice/dm/:targetUserId` — start DM voice call

---

## Real-time

Messages, typing, presence, and voice events stream over WebSocket. See [ws-gateway.md](./ws-gateway.md).

---

## Frontend

- [../apps/comm-svc/customer-portal.md](../apps/comm-svc/customer-portal.md)
