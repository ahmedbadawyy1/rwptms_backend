# Multi-Device Meeting Sessions — Frontend Handoff

**Audience:** Customer portal / meetings UI (web + mobile)  
**Backend status:** Shipped in `meeting-svc` + gateway  
**Parity target:** Zoom / Google Meet / Teams (people vs devices)  
**API reference:** [30-meetings.md](../../../api/30-meetings.md)

---

## 1. Product rule

Treat **one person** in the participant list, with **zero or more device sessions**.

| Action | Meaning |
|--------|---------|
| **Switch to this device** (primary) | Move the call here; disconnect other devices; same person |
| **Join as another device** | Keep both; **this device joins muted** (anti-echo) |
| **Leave (all devices)** | Person exits the meeting |
| **Leave this device** | Only this session disconnects |

Never show two “Ahmed” rows for MacBook + iPhone.

---

## 2. Lobby flow

```
Open /meetings/:id
        ↓
GET /v1/meetings/:id/sessions/me
        ↓
alreadyInMeeting?
   NO → normal join (mode=auto or omit)
   YES → show Already-in-meeting sheet
```

### Wireframe

```
┌─────────────────────────────┐
│        Join Meeting         │
│                             │
│   You're already here on    │
│        another device       │
│                             │
│        💻 MacBook Pro        │
│       Connected · 02:31     │
│                             │
│ ┌─────────────────────────┐ │
│ │   Switch to this device │ │  ← PRIMARY CTA
│ └─────────────────────────┘ │
│                             │
│      Join as another        │
│          device             │
│                             │
│   ⚠️ Mic, camera & speaker  │
│   will stay off to prevent  │
│   audio feedback            │
│                             │
│          Cancel             │
└─────────────────────────────┘
```

### APIs

```http
GET /v1/meetings/:id/sessions/me
Authorization: Bearer <token>
```

```json
{
  "alreadyInMeeting": true,
  "participantId": "…",
  "devices": [
    {
      "sessionId": "…",
      "deviceLabel": "MacBook Pro",
      "platform": "desktop",
      "role": "primary",
      "connectedAt": "…",
      "durationSec": 151
    }
  ]
}
```

**Switch**

```http
POST /v1/meetings/:id/join
{ "mode": "switch", "device": { "label": "iPhone", "platform": "ios" }, "passcode": "…" }
```

**Additional (muted)**

```http
POST /v1/meetings/:id/join
{ "mode": "additional", "device": { "label": "iPhone", "platform": "ios" } }
```

**First join / auto**

```http
POST /v1/meetings/:id/join
{ "mode": "auto", "device": { "label": "MacBook Pro", "platform": "desktop" } }
```

If already connected and `mode` is omitted/`auto` → **409** `ALREADY_IN_MEETING` with `devices[]`. Show the sheet; do not auto-kick.

### Join response (new fields)

| Field | Use |
|-------|-----|
| `sessionId` | Store; use for ping / leave-this-device |
| `joinMode` | `switch` \| `additional` |
| `mediaDefaults` | Apply before enabling tracks (`additional` → all `false`) |
| `devices` | Device chips under your name |
| `displacedSessionIds` | Old sessions that were moved away |
| `livekitToken` / `livekitWsUrl` | Connect LiveKit |
| `participantId` | Merge key for roster |

**Switch media:** honor lobby mic/camera toggles (Meet-style).  
**Additional:** force mic/camera/speaker **off** and show the feedback warning.

---

## 3. LiveKit identity & metadata

| Mode | Identity |
|------|----------|
| Switch / first | `u:{userId}` |
| Additional | `u:{userId}:s:{sessionId}` |

Token **metadata** (JSON string) includes:

`participantId`, `sessionId`, `userId`, `deviceLabel`, `joinMode`, `role`

**Roster merge:** group LiveKit participants by `metadata.participantId` (fallback `userId`). One list row per person; under it show device chips when multiple sessions exist.

Optional soft toast for others: “Ahmed switched devices” — **no** leave/join chime spam.

---

## 4. Signaling — moved device

Listen for LiveKit data topic `meeting.control`:

```json
{
  "type": "meeting.session.moved",
  "reason": "switched_device",
  "toDeviceLabel": "iPhone",
  "toSessionId": "…",
  "fromSessionId": "…"
}
```

Also handle `ParticipantDisconnected` for your local identity.

**Old device screen (never a raw error):**

```
Your meeting was moved to iPhone

[ Rejoin ]
```

Rejoin → back to lobby → `sessions/me` → Switch / Additional again.

---

## 5. In-meeting

### More → Switch device

Same as lobby: open sheet listing other connected devices + CTA to open this meeting on another device (deep link / instructions), or if this device is secondary, call `mode=switch` to become primary.

### Device indicator

```
Ahmed
🟢 iPhone
🟢 MacBook
```

Not:

```
Ahmed - MacBook
Ahmed - iPhone
```

### Heartbeat

Every ~30s while connected:

```http
POST /v1/meetings/:id/sessions/:sessionId/ping
{ "micEnabled": true, "cameraEnabled": false, "speakerEnabled": true }
```

Sessions idle **> 2 minutes** are pruned so “Already in meeting” is not a ghost laptop.

### Leave

| UI | API |
|----|-----|
| Leave meeting | `POST /v1/meetings/:id/leave` (all devices) |
| Disconnect this device only | `POST /v1/meetings/:id/sessions/:sessionId/leave` |

Closing the laptop without Leave is fine: webhook drops that device; mobile continues.

---

## 6. TypeScript sketch

```ts
type JoinMode = 'auto' | 'switch' | 'additional';
type DevicePlatform = 'web' | 'ios' | 'android' | 'desktop' | 'unknown';

interface DeviceSession {
  sessionId: string;
  deviceLabel: string;
  platform: DevicePlatform;
  role: 'primary' | 'secondary';
  connectedAt: string;
  durationSec: number;
}

interface JoinResponse {
  livekitToken: string;
  livekitWsUrl: string;
  meetingId: string;
  participantId: string;
  sessionId: string;
  joinMode: 'switch' | 'additional';
  mediaDefaults: { microphone: boolean; camera: boolean; speaker: boolean };
  devices: DeviceSession[];
  displacedSessionIds: string[];
}
```

---

## 7. QA checklist

- [ ] First join works with `mode=auto` + device label
- [ ] Second device sees Already-in-meeting with duration
- [ ] Switch displaces laptop; laptop shows Moved + Rejoin
- [ ] Participant list still shows one Ahmed after switch
- [ ] Additional joins muted; enabling mic shows feedback warning
- [ ] Ping every 30s; stop ping → after 2 min other device no longer listed
- [ ] Leave this device keeps other device in call
- [ ] Leave meeting removes all devices
- [ ] Close laptop tab; mobile stays connected
- [ ] Host mute still targets the person (all identities)
- [ ] Guests unchanged (single session; no multi-device sheet)

---

## 8. Out of scope

- Guests with multi-device
- Per-track “audio on phone / video on laptop” mix
- Building the portal UI in the backend repo (this doc is the handoff)
