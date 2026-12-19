# Taskio Meet — Hub & entry (customer portal)

**Gateway base:** `/v1/meetings`, `/v1/public/meetings`  
**Entitlement:** `collab.meetings` (+ sub-features in-room)

This doc covers the **Meet product shell** inside the **workspace portal**. For a dedicated `meet.taskio.digital` app (separate repo, guest-first branding), use:

**→ [taskio-meet-standalone-frontend.md](./taskio-meet-standalone-frontend.md)**

In-room collaboration is unchanged — use existing handoffs:

- [meeting-room-collab-ui.md](./meeting-room-collab-ui.md)
- [customer-portal.md](./customer-portal.md)
- [recurring-meetings-frontend.md](./recurring-meetings-frontend.md)
- [multi-device-sessions-frontend.md](./multi-device-sessions-frontend.md)
- [31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md)

---

## 1. Routes (portal)

| Route | Auth | Purpose |
|-------|------|---------|
| `/meet` | JWT | **Meet hub** — New meeting, Schedule, Join with code, lists |
| `/meetings/new` | JWT | Schedule form (default passcode **off**) |
| `/meetings`, `/meetings/:id` | JWT | List + lobby → room (existing) |
| `/meet/join/:joinToken` | Public | Guest lobby — open link (passcode only if enabled) |
| `/meet/join?code=` | Public | Join by short code |
| `/admin/settings/meet` | org_admin | Org Meet policy — [meet-org-admin-settings.md](./meet-org-admin-settings.md) |

**Standalone Taskio Meet** (no portal login): `POST /v1/public/meetings/instant` creates an instant meeting and returns `hostSecret` for host controls. Portal JWT routes above are **not removed**.

---

## 2. Meet hub layout

```
┌─────────────────────────────────────────────────────────────┐
│  Taskio Meet                                                │
├─────────────────────────────────────────────────────────────┤
│  [ New meeting ]     [ Schedule ]     [ Join with code ]    │
├─────────────────────────────────────────────────────────────┤
│  Upcoming                    │  Past (optional tab)         │
│  • Standup 10:00             │                              │
│  • Instant (live)            │                              │
└─────────────────────────────────────────────────────────────┘
```

### 2.1 New meeting (instant)

`POST /v1/meetings/instant`

```json
{
  "title": "Quick sync",
  "passcodeEnabled": false,
  "waitingRoomEnabled": true
}
```

Response includes `joinUrl`, `meetingCode`, `kind: "instant"`, `status: "live"`. Copy **link or code** to share immediately.

### 2.2 Schedule

Navigate to `/meetings/new` → existing `POST /v1/meetings` flow. Default passcode is **false** unless org policy forces passcodes.

Optional body field: `waitingRoomEnabled`.

### 2.3 Join with code

1. `GET /v1/meetings/resolve-code?code=abc-defg-hij` (logged-in preview)
2. `POST /v1/meetings/join-by-code` `{ "code": "abc-defg-hij", "mode": "auto" }`

Guests (no JWT):

1. `GET /v1/public/meetings/by-code/:code`
2. `POST /v1/public/meetings/by-code/:code/join` `{ "displayName": "Jane" }`

Normalize UI input: lowercase, strip spaces.

---

## 3. Open public link (Google Meet style)

Preview (`GET /v1/public/meetings/:joinToken` or by-code) returns:

| Field | Use |
|-------|-----|
| `passcodeEnabled` | Show passcode field only when `true` |
| `guestJoinAllowed` | When `false`, show org-disabled message |
| `meetEnabled` | Org master switch |
| `meetingCode` | Display + copy |

Guest join body: `displayName` required; `passcode` only when `passcodeEnabled`.

---

## 4. Waiting room

When join returns `{ "status": "waiting", "waitingTicketId", "ticketSecret", "meetingId" }`:

- Show “Waiting for host to let you in”
- Store `ticketSecret` with the ticket; poll every 2–3s:
  - `GET /v1/public/meetings/:joinToken/waiting/:ticketId?ticketSecret=`
  - or `GET /v1/public/meetings/by-code/:code/waiting/:ticketId?ticketSecret=`
- On `status: "admitted"`, response includes full LiveKit join payload (same as direct join). The same caller may receive that same payload again for a short replay window; after that, poll returns `WAITING_TICKET_REDEEMED`. A different caller is rejected immediately.
- On `status: "denied"`, show message and return to hub

**Host (in room):**

- `GET /v1/meetings/:id/waiting`
- `POST /v1/meetings/:id/waiting/:ticketId/admit` | `deny`
- `POST /v1/meetings/:id/waiting/admit-all`
- Listen on LiveKit data topic `meeting.control` for `meeting.waiting_updated`

---

## 5. Lock / kick (host)

| Action | API |
|--------|-----|
| Lock new joiners | `POST /v1/meetings/:id/lock` |
| Unlock | `POST /v1/meetings/:id/unlock` |
| Kick participant | `POST /v1/meetings/:id/moderation/kick` `{ "participantId" }` |

LiveKit events: `meeting.room_locked`, `meeting.participant_kicked`.

Join error when locked: `MEETING_LOCKED` (403).

---

## 6. In-room feature parity (unchanged)

Once admitted, use **existing** room shell and APIs:

| Feature | Entitlement | Doc |
|---------|-------------|-----|
| A/V | `collab.meetings` | [31-meetings-frontend-integration.md](../../../api/31-meetings-frontend-integration.md) |
| Chat | `collab.meetings.chat` | [meeting-room-collab-ui.md](./meeting-room-collab-ui.md) |
| Recording | `collab.meetings.recording` | same |
| Attachments | `collab.meetings.attachments` | same |
| Whiteboard | `collab.meetings.whiteboard` | same |
| Live notes | `collab.meetings.livedoc` | same |
| Reactions | `collab.meetings.reactions` | same |
| Moderation | `collab.meetings` | mute-all, mute participant |

Org policy may disable guest chat/attachments/etc. — guests inherit host org; `CHECK_ORG_FEATURE` respects org policy.

---

## 7. QA checklist

- [ ] Hub: instant, schedule link, join code, upcoming list
- [ ] Open guest link without passcode when `passcodeEnabled: false`
- [ ] Passcode required when enabled or org disallows open links
- [ ] Waiting room poll → admit → LiveKit connect
- [ ] Host lock blocks new joiners; kick removes participant
- [ ] Recurring + multi-device + collab panels still work from hub-created meetings
- [ ] org_admin Meet settings page matches [meet-org-admin-settings.md](./meet-org-admin-settings.md)
