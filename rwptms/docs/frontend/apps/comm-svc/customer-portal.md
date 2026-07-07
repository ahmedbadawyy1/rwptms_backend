# comm-svc — Customer SaaS Portal

**Gateway:** `/v1/channels`, message routes, voice routes  
**Entitlements:** `core.chat`, `collab.voice`

---

## 1. Pages

| Route | Entitlement |
|-------|-------------|
| `/channels` | `core.chat` |
| `/channels/:id` | `core.chat` |
| Voice panel in channel | `collab.voice` |

---

## 2. Layout

```
┌────────────┬─────────────────────────┐
│ Channels   │ # engineering           │
│ sidebar    │ messages...             │
│            │ [composer]              │
│ + Voice 🎤 │                         │
└────────────┴─────────────────────────┘
```

---

## 3. APIs

| Method | Path |
|--------|------|
| GET/POST | `/channels` |
| GET/PATCH/DELETE | `/channels/:id` |
| POST/DELETE | `/channels/:id/members` |
| GET/POST | `/channels/:id/messages` |
| GET/POST | `/channels/:id/messages/:msgId/threads` |
| POST | `/channels/:id/voice/join` |

---

## 4. Implementation

- Message list: virtualized scroll, infinite load older
- Composer: markdown or plain text, @mentions via `org-peers`
- WS: `channel.message.created` for live updates
- Voice: separate WebRTC component after join returns credentials

---

## 5. Checklist

- [ ] Channel sidebar + create modal
- [ ] Message thread UI
- [ ] Thread replies
- [ ] Voice join button (entitlement)
- [ ] WS message sync

**Deep dive:** [api/26-communication-frontend-integration.md](../../../api/26-communication-frontend-integration.md) · [FRONTEND_COMMUNICATION.md](../../../FRONTEND_COMMUNICATION.md)
