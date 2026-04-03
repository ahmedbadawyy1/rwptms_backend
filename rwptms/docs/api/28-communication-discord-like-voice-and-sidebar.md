# Communication — Discord-like voice, text focus, and sidebar activity

This document describes **intended product behavior** (aligned with Discord), the **backend APIs** that support it, and **frontend logic** to implement it professionally.

**Prerequisites:** [26-communication-frontend-integration.md](./26-communication-frontend-integration.md), [27-communication-channels-and-voice-howto.md](./27-communication-channels-and-voice-howto.md).

---

## 1) Core concepts (voice vs text)

| Concept | Meaning |
|--------|---------|
| **Text focus channel** | The channel whose **messages** you are reading and typing in (sidebar selection / main panel). |
| **Voice session** | The **single** voice room you are connected to in LiveKit, tied to **one** channel’s voice room (`roomId` + that channel’s `channelId`). |

**Discord-like rule:** Changing the **text focus channel** does **not** disconnect voice. You can be in voice in `#team-a` while reading and sending messages in `#general`. Voice stays active until you **leave voice**, **join voice in another channel** (which moves you), or **lose connection** / explicit logout handling.

---

## 2) User scenarios (what should happen)

### 2.1 In voice in channel A, user selects channel B (text only)

- **Voice:** Stays connected to channel A’s voice session.
- **Text:** User can read and **send messages** in channel B normally.
- **UI:** Show a **persistent voice bar** (or floating chip): “Voice — #channel-a” with **Disconnect** / **Return to channel** so the user is never confused about where their mic is live.

**Frontend must not** call `POST /v1/voice/leave-all` just because the selected text channel changed.

---

### 2.2 User joins voice in channel B while already in voice in channel A

- **Backend:** `POST /v1/voice/:roomId/join` automatically leaves the previous voice session for that user and returns **`leftRoomIds`** (see §4).
- **Frontend:** Disconnect the old LiveKit `Room`, then connect with the new token. You remain in one voice session only.

---

### 2.3 User leaves voice explicitly

- Call **`POST /v1/voice/:roomId/leave`** for that room, or **`POST /v1/voice/leave-all`** if you do not want to track `roomId`.
- Disconnect LiveKit locally.

---

### 2.4 User switches app tab or minimizes (still on the site)

- **Voice should not end** (same as Discord). Keep the LiveKit connection unless the browser throttles background tabs (handle `visibilitychange` if you need to warn or reduce quality; optional).

---

### 2.5 User closes the tab or navigates away from the app entirely

- Browser may tear down WebRTC. Backend may still show the user as “in voice” until **leave** runs or **timeouts** are added later. Minimum viable: use **`beforeunload`** / `pagehide` to **`POST /v1/voice/leave-all`** (best-effort; not 100% reliable on mobile). Document this limitation for users.

---

## 3) Sidebar: who is in voice (avatars under channel names)

### 3.1 Endpoint

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/v1/voice/activity` | Per-channel list of users currently in **active** voice (for your sidebar). |

**Auth:** `Authorization: Bearer <access_token>`

**Response (logical shape; exact wrapping follows gateway `wrapResponse`):**

```json
{
  "data": {
    "channels": [
      {
        "channelId": "<uuid>",
        "participants": [
          {
            "userId": "<uuid>",
            "roomId": "<uuid>",
            "isMuted": false,
            "isVideo": true
          }
        ]
      }
    ]
  }
}
```

- Only includes channels **the current user is allowed to see** (same membership rules as channel list).
- Only includes channels that currently have **at least one** active participant (`left_at` is null in DB, room is active).

### 3.2 Avatars and names

- **`comm-svc` does not store avatar URLs.** Resolve **`userId`** via your existing **users** service (batch fetch by ids) and render circles under each channel row, similar to Discord.

### 3.3 Keeping the sidebar fresh

- **Initial load:** `GET /v1/voice/activity` after channels load.
- **Realtime:** Listen on Socket.IO for **`voice:user_joined`**, **`voice:user_left`**, **`voice:room_ended`** on relevant channels (e.g. rooms you care about: `channel:{channelId}` or org-wide patterns you already use).
- **Fallback:** Poll `GET /v1/voice/activity` every **15–30 seconds** if sockets are flaky.

---

## 4) Join / leave APIs (reference)

| Method | Path | When to use |
|--------|------|-------------|
| `POST` | `/v1/channels/:id/voice` | Create a voice room in a channel. |
| `POST` | `/v1/voice/:roomId/join` | Join that voice room; **auto-leaves** any other voice session for this user. Response includes **`leftRoomIds`** — disconnect those LiveKit sessions before connecting the new one. |
| `POST` | `/v1/voice/:roomId/leave` | Leave one specific room. |
| `POST` | `/v1/voice/leave-all` | Leave **all** active voice sessions for the user. Use for **explicit disconnect**, **logout**, or **best-effort tab close** — **not** for normal “I clicked another text channel”. |
| `GET` | `/v1/voice/activity` | Sidebar voice presence (§3). |
| `GET` | `/v1/channels/:id/voice` | Active voice **rooms** in one channel (restore UI after refresh). |

**NATS pattern (backend):** `comm.voice.activity_org` — see `libs/shared` `NATS_PATTERNS.COMM.VOICE_ACTIVITY_ORG`.

---

## 5) Recommended frontend state

Keep these pieces separate:

```text
selectedChannelId     → text channel for messages + channel:join for socket
activeVoiceRoomId     → current voice room uuid (or null)
voiceChannelId        → channel id where that voice room lives (or null)
livekitRoom           → LiveKit client Room instance
```

- **`selectedChannelId`** changes often (sidebar clicks).
- **`activeVoiceRoomId` / `voiceChannelId`** change only when the user **joins** or **leaves** voice, or when **join** returns **`leftRoomIds`** and you switch sessions.

**Do not** reset voice state when `selectedChannelId` changes unless the user **joins** a new voice room or taps **Leave**.

---

## 6) Anti-patterns (avoid)

| Wrong | Right |
|-------|--------|
| Call `leave-all` on every channel click | Only leave when user disconnects, joins another voice, or logs out / tab close (best-effort). |
| Hide voice UI when switching text channel | Keep a persistent “in voice” indicator tied to **`voiceChannelId`**. |
| Rely only on socket for sidebar | Use `GET /v1/voice/activity` on load + sockets or polling. |

---

## 7) Optional “more professional” polish

| Area | Idea |
|------|------|
| Voice | Mute / deafen; push-to-talk; speaking indicator (LiveKit audio level). |
| Sidebar | Group channels into categories; separate voice vs text channels in layout. |
| Text | Unread counts; mark read; threads; slow mode for announcements. |
| Permissions | Who can join voice, speak, share screen. |

---

## 8) Backend maintenance

After pulling changes that add NATS patterns:

```bash
pnpm run build:shared
```

Restart **gateway** and **comm-svc** so `VOICE_ACTIVITY_ORG` and other handlers are registered.

---

## Related

- [26-communication-frontend-integration.md](./26-communication-frontend-integration.md)
- [27-communication-channels-and-voice-howto.md](./27-communication-channels-and-voice-howto.md)
- [25-communication-system.md](./25-communication-system.md)
