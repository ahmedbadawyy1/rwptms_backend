# Frontend Integration Guide — Real-Time (WebSocket + LiveKit) — May 2026 Update

This document is the **single source of truth for the frontend team** on how to integrate with the new real-time stack: scaled Socket.IO gateway, JWT validation cache, per-user socket caps, and the hardened LiveKit voice pipeline (TCP fallback, embedded TURN, ICE diagnostics).

> Audience: web client (React / Vue / Angular) and the desktop agent.
> Backend version: post-May-2026 rollout (commit including `WS_PORT_1`/`WS_PORT_2`, `LIVEKIT_TURN_*` env vars, and the `comm.voice.diagnostic` NATS pattern).

---

## 1. What changed on the backend (executive summary)

| Area | Change | What the frontend must do |
|------|--------|---------------------------|
| **WebSocket gateway** | Now runs as **two replicas** behind sticky-session reverse proxy. Sockets are coordinated through Redis. | Nothing — Socket.IO client unchanged. The proxy pins each client to one replica via IP hash. |
| **JWT** | New optional `orgPlan` claim → drives per-user socket caps. | No token decoding on the client; just keep using your access token. |
| **Per-user socket cap** | 3 sockets/user (5 for managers/admins, 8 for enterprise plan). When exceeded, the **oldest** socket is evicted. | **Listen for `session_limit` event** (see §2.4). Show a clear "session moved to another tab" UI. |
| **IP rate limit** | 20 new connections per IP per minute. | Treat WS errors with code `RATE_LIMITED` as terminal — back off **without** auto-reconnect. |
| **JWT validation cache** | Auth result cached in Redis for 60s. | Connect handshake is faster — UX win, no code change. |
| **LiveKit TCP fallback** | `tcp_port: 7881` + `allow_tcp_fallback: true` on every server. | Nothing — the LiveKit JS SDK negotiates TCP automatically. |
| **LiveKit TURN/TLS** | Embedded TURN ready (currently opt-in via env). | When enabled, the SDK auto-discovers the TURN URI from the signaling response. **No client config needed.** |
| **Pre-created LiveKit rooms** | Backend pre-creates the room before the first join (room options applied). | Nothing — the join flow is unchanged. |
| **`canPublishData=true`** | All roles can send data-channel messages now (was manager-only). | You can use `room.localParticipant.publishData()` from any role. |
| **NEW: ICE diagnostics endpoint** | `POST /v1/voice/:roomId/diagnostics` accepts client-side WebRTC stats. | **Implement step §3.4** — required for production. |

---

## 2. WebSocket / Socket.IO

### 2.1 Connection URL

Always use the public WebSocket host (Caddy/Nginx → load-balanced ws-gateway pool):

```ts
import { io, Socket } from 'socket.io-client';

const WS_URL = import.meta.env.VITE_WS_URL ?? 'wss://ws.taskio.digital';

const socket: Socket = io(WS_URL, {
  transports: ['websocket'],          // skip polling for cleaner connections
  auth: { token: accessToken },        // sent at handshake; must be a fresh JWT
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 1000,             // 1 s
  reconnectionDelayMax: 10_000,        // cap at 10 s
  randomizationFactor: 0.5,
  timeout: 20_000,
});
```

> **Do not** use `http://…` for Socket.IO. The Socket.IO client upgrades automatically.
> **Do not** disable `reconnection`. The cluster is designed around reconnects.

### 2.2 Authentication

The handshake sends `auth.token`. The backend:

1. Resolves a cached token in Redis (≤60 s old) — instant.
2. Falls back to `auth-svc` over NATS — adds ~30 ms.

If the token is invalid or expired, the server emits an `error` event with code `AUTH_FAILED` and disconnects. **The client must catch this**, refresh the access token, and reconnect.

```ts
socket.on('connect_error', (err) => {
  if ((err as any).data?.code === 'AUTH_FAILED') {
    refreshAccessToken().then((fresh) => {
      socket.auth = { token: fresh };
      socket.connect();
    });
  }
});
```

### 2.3 Reconnect strategy

The Socket.IO defaults are good. Two specific cases to handle:

- **`session_limit`** (see §2.4) → **do not auto-reconnect**. Show UI.
- **`RATE_LIMITED`** → **do not auto-reconnect** for at least 60 s. Show UI.

For everything else (`disconnect` reasons `transport close`, `ping timeout`, etc.) the default exponential backoff is correct.

### 2.4 The `session_limit` event (NEW)

When a user opens too many tabs/devices, the **oldest** socket is evicted.

| Plan / role | Cap |
|-------------|-----|
| Standard user | 3 sockets |
| Manager / org_admin / super_admin | 5 sockets |
| Enterprise plan (any role) | 8 sockets |

The evicted socket receives:

```ts
socket.on('session_limit', (payload: { message: string }) => {
  // payload.message = 'Too many active sessions'
  // Show non-blocking toast/dialog:
  //   "Your session moved to a different tab/device. Click to take it back."
  // If the user clicks, call socket.connect() (a NEW socket will be created
  // and a DIFFERENT old socket on another tab will get the same event).
});
```

**Implementation tip:** distinguish this from a normal disconnect:

```ts
let movedToOtherTab = false;
socket.on('session_limit', () => { movedToOtherTab = true; });
socket.on('disconnect', (reason) => {
  if (movedToOtherTab) {
    showToast('Session continued in another tab — close this one or click here to resume');
    return;                             // do NOT auto-reconnect
  }
  // Default reconnect path for transport errors.
});
```

### 2.5 Rate limit errors

When connecting too many times from the same IP (>20/min), the server emits an `error` with code `RATE_LIMITED` and disconnects.

```ts
socket.on('connect_error', (err) => {
  if ((err as any).data?.code === 'RATE_LIMITED') {
    // Stop reconnecting for 60 s; show user-facing notice.
    socket.disconnect();
    setTimeout(() => socket.connect(), 60_000);
  }
});
```

This is uncommon for normal users — usually only fires when something is buggy (e.g. an infinite reconnect loop). Treat it as a **last-resort circuit breaker**.

### 2.6 Multi-tab support

Multiple tabs from the same user **work natively** — each tab gets its own socket, and broadcasts (e.g. `task.created`, `comm.message.created`) reach every tab via Socket.IO rooms.

You **do not** need `BroadcastChannel` to mirror events between tabs. Just open a socket per tab.

If you want only one tab to be "active" (e.g. only one tab plays notification sounds), use a leader-election library (`tab-election`, `idb-leader`) on top of the per-tab sockets — that's frontend-only logic and unrelated to the gateway.

### 2.7 Server → client events you should listen for

These are unchanged by this rollout, but listed for completeness:

| Event | Payload | When |
|-------|---------|------|
| `connected` | `{ userId, orgId }` | After successful handshake — backend confirms identity. |
| `session_limit` | `{ message }` | Oldest socket evicted (see §2.4). |
| `task.created` / `task.updated` / `task.deleted` | task DTO | Realtime task changes. |
| `task.status_changed` | `{ taskId, status, ... }` | Status moves. |
| `comm.message.created` / `comm.message.updated` | message DTO | Chat. |
| `comm.voice.user_joined` / `comm.voice.user_left` | `{ roomId, userId, channelId }` | Voice room presence. |
| `comm.voice.room_ended` | `{ roomId, channelId }` | Voice room closed. |
| `comm.voice.user_muted` | `{ roomId, userId, mutedBy, isMuted }` | Manager force-mute. |
| `notification.created` | notification DTO | Bell-icon updates. |

Subscribe to the rooms you need by emitting `joinRoom` / `leaveRoom`:

```ts
socket.emit('joinRoom', { room: `channel:${channelId}` });
socket.emit('joinRoom', { room: `task:${taskId}` });
```

### 2.8 Health-check from the frontend

In production, you can sanity-check the gateway pool by hitting:

```bash
curl -sS "https://ws.taskio.digital/socket.io/?EIO=4&transport=polling"
# → 0{"sid":"…","upgrades":["websocket"],"pingInterval":25000,"pingTimeout":60000,"maxPayload":1000000}
```

If you see anything other than that JSON-style response, the gateway is down.

---

## 3. LiveKit (voice/video)

### 3.1 Connection flow (the canonical sequence)

```ts
import { Room, RoomEvent, ConnectionQuality, ConnectionState, Track } from 'livekit-client';

async function joinVoice(roomId: string, accessToken: string) {
  // 1. Hit the backend to get a LiveKit access token + WS URL.
  const res = await fetch(`/v1/voice/${roomId}/join`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
  });
  const { data } = await res.json();
  const { livekitToken, livekitWsUrl, leftRoomIds } = data;

  // 2. (Optional but recommended) If the user was kicked from other rooms,
  //    disconnect their existing local LiveKit room instance(s) first.
  if (leftRoomIds?.length && currentRoom) {
    await currentRoom.disconnect();
  }

  // 3. Create the Room object and wire events BEFORE connecting.
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
    publishDefaults: {
      audioPreset: { maxBitrate: 32_000 }, // 32 kbps voice; bump for music
      dtx: true,                            // drop silence packets
      red: true,                            // forward error correction
    },
  });

  bindRoomEvents(room, roomId, accessToken);

  // 4. Connect. autoSubscribe = true means we receive everyone else's audio.
  await room.connect(livekitWsUrl, livekitToken, { autoSubscribe: true });

  // 5. Wait until ICE actually reaches `connected` BEFORE publishing the mic.
  //    Without this, you can publish into a half-broken peer connection and
  //    get one-way audio. The SDK already gates on this internally for the
  //    initial offer/answer, but publishing user-media should always be
  //    fired AFTER the room signals it is fully connected.
  if (room.state !== ConnectionState.Connected) {
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('LiveKit connect timeout')), 15_000);
      room.once(RoomEvent.Connected, () => { clearTimeout(t); resolve(); });
    });
  }

  // 6. Publish the local microphone.
  await room.localParticipant.setMicrophoneEnabled(true);

  // 7. Sample WebRTC stats once and report to the backend (NEW; see §3.4).
  reportIceDiagnosticsOnce(room, roomId, accessToken).catch(() => {/* swallow */});

  return room;
}
```

### 3.2 Room event handling

```ts
function bindRoomEvents(room: Room, roomId: string, accessToken: string) {
  room.on(RoomEvent.ConnectionQualityChanged, (quality, participant) => {
    // quality ∈ { Excellent, Good, Poor, Lost }
    // Update the UI badge next to each participant's name.
    updateQualityBadge(participant.identity, quality);
  });

  room.on(RoomEvent.ParticipantConnected, (p) => addToVoicePanel(p));
  room.on(RoomEvent.ParticipantDisconnected, (p) => removeFromVoicePanel(p));

  room.on(RoomEvent.TrackSubscribed, (track, _pub, participant) => {
    if (track.kind === Track.Kind.Audio) {
      const el = track.attach();
      el.id = `audio-${participant.identity}`;
      document.body.appendChild(el);
    }
  });

  room.on(RoomEvent.TrackUnsubscribed, (track) => {
    track.detach().forEach((el) => el.remove());
  });

  room.on(RoomEvent.Disconnected, (reason) => {
    // reason ∈ { CLIENT_INITIATED, ROOM_DELETED, PARTICIPANT_REMOVED, SERVER_SHUTDOWN, ... }
    cleanupVoiceUI(roomId);
  });

  room.on(RoomEvent.Reconnecting, () => showToast('Reconnecting voice…'));
  room.on(RoomEvent.Reconnected,  () => showToast('Voice restored'));

  // Manager force-mute via the WS gateway → also reflect locally.
  socket.on('comm.voice.user_muted', ({ roomId: rid, userId, isMuted }) => {
    if (rid !== roomId || userId !== currentUserId) return;
    if (isMuted) room.localParticipant.setMicrophoneEnabled(false);
  });
}
```

### 3.3 Pre-connect warmup (recommended for snappy UX)

Opening the LiveKit WebSocket has a ~300 ms cost. If you want the voice UI to be instant when the user clicks **Join Call**, prefetch the WS connection on app boot:

```ts
// On app startup or when the user enters a channel that has voice rooms:
const pre = new Room();
pre.prepareConnection(livekitWsUrl).catch(() => {/* ignore */});
// Discard `pre`. The TLS + WS handshake is now warm in the browser network stack.
```

`prepareConnection` is officially supported (`livekit-client` ≥ 2.5).

### 3.4 ICE diagnostics — REQUIRED

After a peer connection reaches `Connected`, sample the **selected candidate-pair** and POST it to the backend. This is what tells you whether voice is going UDP-direct, TCP-fallback, or relay/TURN — and it's how production incidents get diagnosed.

```ts
async function reportIceDiagnosticsOnce(
  room: Room,
  roomId: string,
  accessToken: string,
) {
  // Wait one second so stats stabilise after the initial offer/answer.
  await new Promise((r) => setTimeout(r, 1000));

  const pc = (room.engine as any).publisher?.pc as RTCPeerConnection | undefined;
  if (!pc) return;
  const stats = await pc.getStats();

  let pair: any, local: any, remote: any;
  stats.forEach((s: any) => {
    if (s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded') {
      pair = s;
    }
  });
  if (!pair) return;
  stats.forEach((s: any) => {
    if (s.id === pair.localCandidateId)  local  = s;
    if (s.id === pair.remoteCandidateId) remote = s;
  });

  const body = {
    selectedPairType:    local?.candidateType,           // 'host' | 'srflx' | 'prflx' | 'relay'
    localCandidateType:  local?.candidateType,
    remoteCandidateType: remote?.candidateType,
    protocol:            local?.protocol,                // 'udp' | 'tcp' | 'tls'
    rttMs:               Math.round((pair.currentRoundTripTime ?? 0) * 1000),
    bitrateKbps:         Math.round((pair.availableOutgoingBitrate ?? 0) / 1000),
    networkType:         (local as any)?.networkType,    // 'wifi' | 'cellular' | 'ethernet' | …
    iceConnectionState:  pc.iceConnectionState,
  };

  await fetch(`/v1/voice/${roomId}/diagnostics`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify(body),
  });
}
```

The endpoint is **fire-and-forget** — never block the UI on its result. If you want, repeat the sampling every 30 s during long calls so the backend can flag mid-call degradation.

> Backend behaviour: degraded reports (`selectedPairType=relay`, `rttMs > 200`, or `packetLossPct > 5`) are logged at **warn** level in `comm-svc` and emitted as `comm.voice.diagnostic_recorded` for downstream metric collectors.

### 3.5 Connection-quality UI (recommended)

Bind `RoomEvent.ConnectionQualityChanged` to a coloured badge per participant — ops uses this constantly:

| Quality | Badge | Hover tooltip |
|---------|-------|----------------|
| `Excellent` | green | Network excellent |
| `Good` | yellow | Network good |
| `Poor` | orange | Audio may sound choppy |
| `Lost` | red | No connection |

For the local participant, also surface the `selectedPairType` from §3.4 — *"Connecting via TURN relay"* is meaningful information when a user is on a corporate network.

### 3.6 Error / fallback handling

| Failure | Cause | UX |
|---------|-------|-----|
| `room.connect()` rejects with `ConnectionError(LiveKitError, ServerUnreachable)` | LiveKit signaling unreachable (network or DNS). | Retry once after 2 s. If still failing, show "Voice service unavailable, try again later." |
| `RoomEvent.Disconnected` with reason `SERVER_SHUTDOWN` | LiveKit container restarted (deploy). | Auto-rejoin the same room — call your `/v1/voice/:roomId/join` again. |
| `RoomEvent.Disconnected` with reason `PARTICIPANT_REMOVED` | A manager ended the room. | Tear down the voice UI; show "Call ended by host." |
| ICE `connectionState` stuck on `checking` for >10 s | UDP blocked, TCP fallback also blocked. | Either (a) the embedded TURN is enabled and will recover within a few seconds, or (b) the user's network blocks WebRTC entirely. Show "Your network is blocking voice. Switch to mobile data or contact IT." |
| `room.connect()` rejects with `Permission denied` (microphone) | Browser permission. | Show explicit "Allow microphone access" UI; deep-link to chrome://settings/content/microphone (or equivalent). |

### 3.7 Ending a call

When the user clicks **Leave**:

```ts
async function leaveVoice(roomId: string, accessToken: string) {
  await room.disconnect();                   // closes WebRTC immediately
  await fetch(`/v1/voice/${roomId}/leave`, { // tells the backend
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}
```

When the user switches to a different text channel, the **Discord-style auto-leave** also works — call `/v1/voice/leave-all` and discard the local `Room`. The backend emits `comm.voice.user_left` for every previous room.

### 3.8 Screen sharing (already supported)

```ts
await room.localParticipant.setScreenShareEnabled(true);
// Notify the backend so the channel sidebar updates for everyone:
await fetch(`/v1/voice/${roomId}/screen-share`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${accessToken}`,
  },
  body: JSON.stringify({ isSharing: true }),
});
```

(Stop sharing is symmetric: `setScreenShareEnabled(false)` + same POST with `isSharing: false`.)

---

## 4. Production readiness checklist (frontend)

Tick each before shipping the new voice/realtime UX.

### WebSocket
- [ ] Socket.IO client points at `wss://ws.<your-domain>` from a build-time env var (no hardcoded URL).
- [ ] `auth.token` set at connect time AND refreshed on `connect_error → AUTH_FAILED`.
- [ ] `session_limit` event handled with a clear UI (toast or modal). No auto-reconnect on this event.
- [ ] `RATE_LIMITED` errors back off ≥60 s, no infinite retry.
- [ ] Exponential reconnect (`reconnectionDelay` 1 s → max 10 s).
- [ ] Verified that opening 4+ tabs as a standard user evicts the oldest tab and the others stay alive.

### LiveKit
- [ ] `Room.prepareConnection(livekitWsUrl)` called on app boot or when the user enters a voice-enabled channel.
- [ ] Mic publish (`setMicrophoneEnabled(true)`) is called **after** `RoomEvent.Connected`, never inside `room.connect()` chain.
- [ ] Connection-quality badge bound to `RoomEvent.ConnectionQualityChanged`.
- [ ] ICE diagnostics POST to `/v1/voice/:roomId/diagnostics` 1 s after `Connected`.
- [ ] `Reconnecting` / `Reconnected` events surface a toast.
- [ ] `Disconnected` cleans up audio elements (`track.detach().forEach(el => el.remove())`) so users don't get ghost audio.
- [ ] On manager force-mute (`comm.voice.user_muted` over WS) the local mic is actually disabled.
- [ ] LiveKit version pinned to `livekit-client` **≥ 2.5** in `package.json`.

### General
- [ ] All real-time UI is feature-flagged so you can disable it for a specific user/org if a deploy goes sideways.
- [ ] Production build sets `import.meta.env.MODE = 'production'` so the LiveKit SDK and Socket.IO client run with debug logs off.
- [ ] CSP / CORS: the SPA origin matches `WS_CORS_ORIGINS` exactly (the backend reflects the request origin, but `*` is dev-only).

---

## 5. End-to-end smoke test (5 minutes)

Run this every time the backend deploys.

1. **Open the app in two different browsers** as two different users (Alice and Bob, ideally on different networks).
2. **WebSocket** — both users see the green "online" indicator within 2 s.
3. **Chat** — Alice sends a message. Bob sees it within 1 s.
4. **Tasks** — Alice creates a task assigned to Bob. Bob's task list updates without refresh.
5. **Voice** — Alice clicks **Join Call**. Mic goes live within 2 s.
6. Bob joins the same call. Both should hear each other within 2 s.
7. Bob opens `chrome://webrtc-internals` → confirm the active peer connection has a `nominated` / `succeeded` candidate-pair (preferably `srflx`/`srflx`, acceptable `relay`/* if behind hard NAT).
8. Alice clicks **Leave**. Bob hears the leave sound; the participant disappears.
9. Both users open a 4th tab — the oldest tab should show the **session_limit** notice.

If any step fails, capture:
- The browser console (Socket.IO errors).
- The relevant `comm-svc` log (`docker compose logs --tail=200 comm-svc`).
- A screenshot of `chrome://webrtc-internals` showing the candidate-pair.

---

## 6. Reference: backend endpoints touched by this guide

| Method & path | Purpose |
|---------------|---------|
| `POST /v1/voice/{roomId}/join` | Returns `{ livekitToken, livekitWsUrl, leftRoomIds }`. Always call before `room.connect`. |
| `POST /v1/voice/{roomId}/leave` | Records the leave. The local `room.disconnect()` closes WebRTC immediately. |
| `POST /v1/voice/leave-all` | Discord-style. Use when the user switches text channel. |
| `POST /v1/voice/{roomId}/diagnostics` | **NEW**. Submit ICE / RTT / loss telemetry. Fire-and-forget. |
| `POST /v1/voice/{roomId}/mute/{targetId}` | Manager-only. Fires `comm.voice.user_muted` on the target's socket. |
| `DELETE /v1/voice/{roomId}` | End the room (manager+). |
| `GET /v1/voice/activity` | Sidebar presence per channel. Refresh after `comm.voice.user_joined`/`user_left`. |
| `POST /v1/channels/{id}/voice` | Create a voice room in a channel. |
| `POST /v1/voice/dm/{targetUserId}` | Start a 1-on-1 voice call. |

Full Swagger spec lives at `https://api.taskio.digital/api/docs` (production) or `http://127.0.0.1:3000/api/docs` (local dev).

---

## 7. Open questions / future work (no action needed today)

These are tracked for the next iteration — the frontend can ignore them for now.

- **Per-`comm-svc` Prometheus counter for ICE diagnostics.** Today the data flows as logs and a `comm.voice.diagnostic_recorded` NATS event; we'll wire it to a counter so you can see *"X% of users went over relay this hour"* on a dashboard.
- **Adaptive bitrate hints.** The backend may eventually push a "downgrade to 16 kbps" event when persistent loss is detected; client should listen on a TBD WS event.
- **Frontend token refresh on socket** — when access tokens get short TTLs (planned), the client will need to push a new `token` to an existing socket without disconnecting (`socket.emit('refresh_auth', { token })`). Not implemented yet.
