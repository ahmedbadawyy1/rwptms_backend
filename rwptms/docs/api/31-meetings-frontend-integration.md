# Meetings — Frontend integration guide

Base URL: **`/v1`**. Authenticated routes require **`Authorization: Bearer <access_token>`**.

API reference: [30-meetings.md](./30-meetings.md)  
Voice/LiveKit client: [26-communication-frontend-integration.md](./26-communication-frontend-integration.md)

---

## Routes to add

| Route | Purpose |
|-------|---------|
| `/meetings` | List upcoming/past meetings |
| `/meetings/new` | Create meeting form |
| `/meetings/:id` | Meeting detail / lobby |
| `/meet/join/:joinToken` | Public guest join (no login) |

`joinUrl` from API uses `PUBLIC_APP_URL` + `/meet/join/{joinToken}` — match this route.

---

## Create meeting form

Fields:

- Title, description, start/end datetime, timezone
- **Passcode enabled** toggle (`passcodeEnabled`, default `true`)
- **Send reminder 15 min before** checkbox (`reminderEmail15MinBefore`, default `false`)
- Invite org members (`participantUserIds`) — use `GET /v1/users/org-peers`
- External emails (`externalEmails`)

```http
POST /v1/meetings
```

Save `joinUrl`, `passcode` (shown once), and `id` from the response.

---

## Join flows

### Authenticated org member

```http
POST /v1/meetings/:id/join
{ "passcode": "482913" }
```

Omit `passcode` when `passcodeEnabled` is false.

Response:

```json
{
  "livekitToken": "...",
  "livekitWsUrl": "ws://...",
  "meeting": { ... }
}
```

Connect with `@livekit/components-react` (same as comm voice).

### Guest (no login)

1. `GET /v1/public/meetings/:joinToken` → read `passcodeEnabled`
2. If `passcodeEnabled`: show name + passcode form
3. Else: show name-only form
4. `POST /v1/public/meetings/:joinToken/join`

```json
{
  "displayName": "Guest Name",
  "email": "optional@example.com",
  "passcode": "only-if-required"
}
```

---

## During a live meeting

Host panel **Invite people**:

```http
POST /v1/meetings/:id/participants
{
  "userIds": ["internal-uuid"],
  "emails": ["external@example.com"]
}
```

Works while `status` is `scheduled` or `live`. New invitees receive email immediately.

Anyone with the link can still join without being invited (passcode gate if enabled).

---

## End meeting

Host only:

```http
POST /v1/meetings/:id/end
```

---

## Notifications

In-app types: `meeting_invited`, `meeting_reminder`  
Deep-link: `reference_type: meeting` → `/meetings/{meetingId}` or use `joinUrl` from payload.

---

## Local dev

```bash
docker compose up -d postgres-meeting nats livekit mailhog
pnpm start:dev:meeting-svc
```

Emails: MailHog UI `http://localhost:8025`
