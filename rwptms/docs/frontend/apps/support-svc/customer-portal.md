# support-svc — Customer SaaS Portal

**Gateway:** `/v1/support`

---

## 1. Roles

| Action | employee | manager | org_admin |
|--------|:--------:|:-------:|:---------:|
| Create ticket | ✓ | ✓ | ✓ |
| View own tickets | ✓ | ✓ | ✓ |
| Reply | ✓ | ✓ | ✓ |
| Close ticket | — | — | ✓ |

---

## 2. Pages

| Route | APIs |
|-------|------|
| `/support` | `GET /support/tickets` |
| `/support/new` | `POST /support/tickets` |
| `/support/:id` | messages thread |

---

## 3. APIs

| Method | Path |
|--------|------|
| GET | `/support/tickets` |
| POST | `/support/tickets` — `{ subject, body, priority? }` |
| GET | `/support/tickets/:id` |
| POST | `/support/tickets/:id/messages` |
| PATCH | `/support/tickets/:id/close` |

---

## 4. UI

- Ticket list: status badge, subject, updated at
- Thread: chat-style messages (customer vs support)
- New ticket form: subject, description, priority select

---

## 5. Checklist

- [ ] Ticket list + create
- [ ] Message thread
- [ ] Close ticket (org_admin)
