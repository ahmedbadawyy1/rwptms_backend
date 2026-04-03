# Communication — How to create channels + voice rooms (frontend + backend)

Base URL: **`/v1`**. All routes require **`Authorization: Bearer <access_token>`**.

WebSocket (Socket.IO): **`RWPTMS_WS_URL`** (default `http://localhost:3011`) with `auth: { token }`.

Voice/Video: Livekit (server URL returned from backend as `livekitWsUrl`).

---

## 1) Create channels

### 1.1 System channels (auto-created)

These are created automatically by `comm-svc` from NATS events:
- `#general` and `#announcements` on `user.registered` (org created)
- `#team-{name}` on `team.created`

**How to verify they exist (frontend/admin):**

| Method | Path |
|---|---|
| `GET` | `/v1/channels` |

If you don’t see system channels, it usually means the org/team creation events did not run in this environment yet.

---

### 1.2 Create a custom channel (manager/admin)

| Method | Path |
|---|---|
| `POST` | `/v1/channels` |

**Body:**

```json
{
  "name": "backend-team",
  "description": "Backend chat",
  "memberIds": ["<user-uuid-1>", "<user-uuid-2>"]
}
```

**Notes:**
- The creator is added automatically as channel `owner`.
- `memberIds` is optional.

---

### 1.3 Add/remove members (manager/admin)

| Method | Path | Body |
|---|---|---|
| `POST` | `/v1/channels/:id/members` | `{ "userId": "<target-user-uuid>" }` |
| `DELETE` | `/v1/channels/:id/members/:userId` | (none) |

---

### 1.4 Archive a channel (org admin)

| Method | Path |
|---|---|
| `DELETE` | `/v1/channels/:id` |

This marks the channel as archived (hidden from normal lists).

---

### 1.5 Direct messages (DM)

There are two supported approaches:

- **DM as a channel**: a `direct` channel with exactly 2 members.
- **DM + voice call**: use the voice DM API (Section 3.4) which auto-creates the DM channel if missing.

If you want “DM text first” behavior, create a `direct` channel from your UI by calling `POST /v1/channels` and passing the other user in `memberIds`.

---

## 2) Messages (needed before voice UX)

### 2.1 Load message history (cursor pagination)

| Method | Path |
|---|---|
| `GET` | `/v1/channels/:id/messages?cursor=&limit=` |

### 2.2 Send a message

| Method | Path |
|---|---|
| `POST` | `/v1/channels/:id/messages` |

**Body:**

```json
{ "content": "Hello team" }
```

### 2.3 Mark channel as read

| Method | Path |
|---|---|
| `POST` | `/v1/channels/:id/read` |

Frontend usually triggers this when the user opens the channel and scrolls to the bottom.

---

## 3) Voice rooms (audio/video calls)

### 3.0 List active voice rooms (restore after refresh — Discord-style)

After a full page reload, the browser loses WebRTC state. The **room stays open on the server** unless someone calls **End voice** (`DELETE /v1/voice/:roomId`). Empty rooms are **not** auto-closed when the last person disconnects.

| Method | Path |
|---|---|
| `GET` | `/v1/channels/:channelId/voice` |

**Response:** array of active `VoiceRoom` rows for that channel (e.g. `id`, `name`, `livekitRoom`, `isActive`).

**Frontend flow after load:**

1. Open channel → `GET /v1/channels/:id/messages` (and paginate) so **chat history** comes from the API, not only React state.
2. `GET /v1/channels/:id/voice` → if length ≥ 1, pick `roomId` (e.g. latest).
3. `POST /v1/voice/:roomId/join` → get a **new** `livekitToken` and reconnect `LiveKitRoom`.
4. Optionally store `roomId` in `sessionStorage` keyed by `channelId` as a hint before step 2.

**Do not** call `POST /v1/voice/:roomId/leave` on every React `useEffect` cleanup if you want refresh to feel like Discord — only call **leave** when the user clicks **Leave**. (Tab close without leave: user row may still show “in room” until timeout/cleanup — acceptable for MVP.)

---

### 3.1 Create a voice room inside a channel

| Method | Path |
|---|---|
| `POST` | `/v1/channels/:id/voice` |

**Body:**

```json
{ "name": "Daily standup" }
```

**Response:**
- `{ roomId, livekitRoom }` (and the server will broadcast `voice:room_created` on Socket.IO)

---

### 3.2 Join a voice room (get Livekit token)

| Method | Path |
|---|---|
| `POST` | `/v1/voice/:roomId/join` |

**Response:**

```json
{
  "livekitToken": "<jwt>",
  "livekitWsUrl": "wss://<your-livekit-host>:7881"
}
```

---

### 3.3 Leave / end voice room

| Method | Path | Who |
|---|---|---|
| `POST` | `/v1/voice/:roomId/leave` | Any participant |
| `DELETE` | `/v1/voice/:roomId` | Manager/admin or creator |

---

### 3.4 Start a DM voice call

| Method | Path |
|---|---|
| `POST` | `/v1/voice/dm/:targetUserId` |

Behavior:
- Creates the DM channel if missing
- Creates a voice room in that DM channel
- Returns a Livekit token for the caller

---

## 4) Frontend: Socket.IO wiring (realtime chat + voice signals)

### 4.1 Connect

- Connect to `RWPTMS_WS_URL` with `auth: { token }`.
- After connect, `ws-gateway` auto-joins `channel:{channelId}` rooms for all your memberships.

### 4.2 Join/leave an active channel (recommended)

When user switches channels:
- emit `channel:leave` for previous channel
- emit `channel:join` for new channel

### 4.3 Events to handle

**Chat:**
- `message:new`
- `message:edited`
- `message:deleted`
- `message:reaction`
- `user:typing`
- `mention:new`

**Voice:**
- `voice:room_created`
- `voice:user_joined`
- `voice:user_left`
- `voice:room_ended`

---

## 5) Frontend: React + Livekit (voice/video UI)

### 5.1 Install packages (frontend repo)

```bash
pnpm add @livekit/components-react @livekit/client
```

### 5.2 Minimal React component

Flow:
1) Call backend join API to get `{ livekitToken, livekitWsUrl }`
2) Render Livekit room UI with those values

Example (simplified):

```tsx
import { useEffect, useState } from 'react';
import { LiveKitRoom, VideoConference } from '@livekit/components-react';
import '@livekit/components-styles';

type JoinRes = { livekitToken: string; livekitWsUrl: string };

export function VoiceRoomPanel({ roomId, accessToken }: { roomId: string; accessToken: string }) {
  const [join, setJoin] = useState<JoinRes | null>(null);

  useEffect(() => {
    (async () => {
      const res = await fetch(`/v1/voice/${roomId}/join`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
      });
      const json = await res.json();
      // Your API wraps responses; adjust if needed:
      const data = json?.data ?? json;
      setJoin({ livekitToken: data.livekitToken, livekitWsUrl: data.livekitWsUrl });
    })();
  }, [roomId, accessToken]);

  if (!join) return <div>Joining voice…</div>;

  return (
    <LiveKitRoom token={join.livekitToken} serverUrl={join.livekitWsUrl} connect>
      <VideoConference />
    </LiveKitRoom>
  );
}
```

### 5.3 Production notes

- `livekitWsUrl` must be a browser-reachable URL (not Docker internal).
- For real deployments you’ll need TURN + UDP port ranges properly exposed.

### 5.4 Error: `api-key and api-secret must be set` (comm-svc logs)

Livekit’s Node SDK needs **non-empty** `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. They must match the **`keys:`** block in `livekit.yaml` (same key name and secret value).

**Local dev (Docker Livekit):** copy from `.env.example`:

```env
LIVEKIT_API_KEY=devkey
LIVEKIT_API_SECRET=devkey_secret_change_me
LIVEKIT_WS_URL=ws://localhost:7880
```

Restart `comm-svc` after editing `.env`. If `LIVEKIT_API_SECRET` is missing or blank, token generation fails with that error.

### 5.5 `ConnectionError: could not establish pc connection` / `PublishTrackError: engine not connected` — front or back?

**Where it is handled**

| Layer | What it does |
|--------|----------------|
| **Backend (`comm-svc`)** | Issues a **JWT** and returns **`livekitWsUrl`**. It does **not** carry audio/video and cannot fix WebRTC ICE failures. |
| **Livekit server** | Terminates WebRTC (signaling + SFU). Must be reachable from the browser on the URL you pass to `LiveKitRoom`. |
| **Frontend** | Connects with `@livekit/client`, publishes mic/cam. You should **show errors**, **retry**, and **only publish after the room is connected** (see below). |

So: **fix connectivity and Livekit URL in infra + frontend**, not by changing Nest “voice” handlers.

**Common causes**

1. **`serverUrl` wrong for the page**
   - Local Vite on `http://localhost:5173` → use **`ws://localhost:7880`** (matches Docker `7880:7880`).
   - Page served on **`https://`** → browsers often require **`wss://`** to the Livekit host; mixed content (`https` page → `ws://`) can be blocked.
2. **Publishing before connected**  
   Errors like `publishing rejected as engine not connected` mean the UI called `setMicrophoneEnabled(true)` (or similar) **before** `Room` connected. Wait for `RoomEvent.Connected` or use `LiveKitRoom`’s connected state before toggling mic.
3. **UDP / ICE (Docker)**  
   Livekit uses RTP on a **UDP port range** (see `livekit.yaml` `rtc.port_range_*`). If Docker does **not** publish that UDP range to the host, the browser may fail ICE with **`could not establish pc connection`**. For local dev, either:
   - map a UDP range on the `livekit` service, or  
   - run Livekit with networking that exposes those ports (team-specific).
4. **`use_external_ip: true`** in `livekit.yaml`  
   On some machines Docker reports an IP the browser cannot use. If ICE fails only on one machine, try Livekit docs for `node_ip` / NAT settings for dev.

**Frontend pattern (conceptual)**

- Don’t enable mic until `room.state === 'connected'` (or use `RoomAudioRenderer` / components that assume connection).
- Catch `ConnectionError` and show “Check microphone permission and network” + retry.

### 5.6 `could not establish signal connection: Failed to fetch`

This happens **before** WebRTC media. The Livekit **JS client** cannot open the **signaling** WebSocket / HTTP to the URL you pass as `serverUrl` (same as `livekitWsUrl` from your API).

**Checklist (in order)**

1. **Livekit container is running**  
   `docker compose ps` → `livekit` up. From the host:  
   `curl -sS -o /dev/null -w "%{http_code}" http://127.0.0.1:7880/`  
   You should get a response (e.g. `200` or `404`), not “connection refused”.

2. **`serverUrl` must match what the browser can open**  
   - Dev on the same PC: **`ws://127.0.0.1:7880`** or **`ws://localhost:7880`**.  
   - Set `LIVEKIT_WS_URL` in **`rwptms/.env`** for `comm-svc` so join returns that URL.  
   - **Phone / another PC:** `localhost` is wrong — use the host machine’s **LAN IP**, e.g. `ws://192.168.1.10:7880`, and open firewall port **7880** (and UDP range).

3. **HTTPS page + `ws://` = often blocked (mixed content)**  
   If the portal is **`https://...`** (including `https://localhost:5173`), the browser may block **`ws://`**. Use **HTTP** for local dev (`http://localhost:5173`), put Livekit behind **TLS** (`wss://`), or proxy WebSocket through the same origin.

4. **VPN / corporate proxy**  
   Can block WebSocket to `localhost`. Try disconnecting VPN or allowlisting the port.

5. **UDP range (after signaling works)**  
   Repo `docker-compose.yml` publishes **`50000-50100/udp`** with matching `rtc.port_range_*` in `livekit.yaml`. After changing either file, run:  
   `docker compose up -d livekit`  
   If you still only see **signal** errors, fix steps 1–3 first; UDP matters for **media** after the socket connects.

---

## 6) Quick manual test checklist

1) Login and copy token
2) `GET /v1/channels`
3) Create a channel `POST /v1/channels`
4) Send a message `POST /v1/channels/:id/messages`
5) Connect Socket.IO and verify you receive `message:new`
6) Create voice room `POST /v1/channels/:id/voice`
7) Join voice `POST /v1/voice/:roomId/join` and verify token is returned

---

## Related

- [25-communication-system.md](./25-communication-system.md)
- [26-communication-frontend-integration.md](./26-communication-frontend-integration.md)
- [28-communication-discord-like-voice-and-sidebar.md](./28-communication-discord-like-voice-and-sidebar.md) — Discord-like voice vs text focus, sidebar activity, `leave-all` vs channel switch
- OpenAPI JSON: `GET /api/docs-json` (Swagger UI: `/api/docs`)

