# 01 — Backend Tasks (Cursor-ready)

**Repo:** `ahmedbadawyy1/rwptms_backend` (NestJS monorepo under `rwptms/`: `apps/meeting-svc`, `apps/gateway`, `apps/collab-svc`, `apps/ws-gateway`, `libs/shared`, `livekit.yaml`, `docker-compose.prod.yml`)
**Source of truth:** Phase 1 audit report (`phase1-audit-report.md`) + `00-execution-order-and-contracts.md` (contracts, waves, traceability).
**Global rules for every task:** read the actual code before editing; keep the existing NestJS module structure and code style; one concern per commit; never remove or rename existing response fields used by Portal, Taskio Meet, or the Flutter clients (additive only); every new moderation/host endpoint must authorize server-side for **all three host auth types** (Portal workspace JWT, Meet JWT `/v1/meet/*`, public `hostSecret` `/v1/public/meetings/host/:meetingId/*`).

Path key (all paths verified against the current `main` tree):
- MS = `rwptms/apps/meeting-svc/src`
- GW = `rwptms/apps/gateway/src/controllers/meeting`
- SH = `rwptms/libs/shared/src/utils/livekit.ts`

---

## Wave 0 — Security & Critical Fixes

### BE-01: Reject unverified LiveKit webhooks with HTTP 401
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-02
- **Roadmap:** Prerequisite for server-authoritative host transfer and presence
- **Dependencies:** None

**Files to touch:**
- `rwptms/apps/meeting-svc/src/meeting-http.controller.ts` (lines 86–98: the `catch` that falls back to unverified `req.body`)

**Cursor Task Prompt:**
> In `rwptms/apps/meeting-svc/src/meeting-http.controller.ts`, the LiveKit webhook handler verifies the request with `WebhookReceiver.receive(raw, authorization)`, but on any failure the `catch` block at lines 86–98 logs a warning and then processes the unverified `req.body` (or `JSON.parse(raw)`). This lets anyone forge `participant_left`, `room_finished` or other webhook events and manipulate meeting state.
> Fix: when verification fails, log a structured warning (`event: 'livekit_webhook_rejected'`, reason, remote IP, no secrets) and throw `UnauthorizedException` so the endpoint returns HTTP 401. Remove both fallbacks to `req.body` and to parsing the raw body after failure. Make sure the raw request body is what gets verified (confirm the raw-body setup in `rwptms/apps/meeting-svc/src/main.ts`; if the raw body is missing, reject instead of falling back). Keep the dev-key fallback lines 80–83 untouched here (handled in BE-02). Do not change the success response `{ ok: true }` or any event-handling logic.
> Non-goals: no changes to webhook event handlers, no changes to gateway routes.

**Acceptance Criteria:**
1. A webhook POST with a missing or invalid `Authorization` header returns 401 and no meeting state changes.
2. A webhook POST whose body was modified after signing returns 401.
3. A correctly signed LiveKit webhook is processed exactly as before.
4. Unit test added for valid, invalid, and missing-signature cases.

---

### BE-02: Fail fast in production when LiveKit credentials are missing or are dev defaults
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-08
- **Roadmap:** Security prerequisite
- **Dependencies:** None

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (lines 203–219: `LIVEKIT_DEV_KEY`, `LIVEKIT_DEV_SECRET`, `pickLivekitConfigFromEnv`)
- `rwptms/apps/meeting-svc/src/meeting-http.controller.ts` (lines 80–83: separate dev-secret fallback for the webhook receiver)
- `[NEW] rwptms/libs/shared/src/utils/livekit-config.spec.ts`

**Cursor Task Prompt:**
> `pickLivekitConfigFromEnv` in `rwptms/libs/shared/src/utils/livekit.ts` (lines 206–219) silently falls back to `devkey` / `devkey_secret_change_me` when `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` are unset, even in production. The webhook controller (`meeting-http.controller.ts:80-83`) has its own copy of the same fallback.
> Fix: add an optional `NODE_ENV` already exists in the input type — when `NODE_ENV === 'production'` and either key is missing/blank or equals the dev default, throw a clear startup error naming the missing variable (never print the secret). Keep the dev fallback for non-production only. Route the webhook controller through the same helper so there is one source of truth. Ensure the service fails at bootstrap, not on the first request.
> Non-goals: do not change token grant logic or URLs.

**Acceptance Criteria:**
1. Booting meeting-svc with `NODE_ENV=production` and no LiveKit keys throws at startup.
2. Booting with production and `LIVEKIT_API_SECRET=devkey_secret_change_me` throws at startup.
3. Local/dev without keys still boots with the dev defaults.
4. Webhook verification uses the same resolved key/secret as token signing.

---

### BE-03: Send all server control packets as RELIABLE data
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-04
- **Roadmap:** Server-Authoritative Host Transfer (delivery of `host_promoted` / `host_changed`)
- **Dependencies:** None

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (lines 333–345: `sendLivekitRoomData`, `kind = 1` at line 342)

**Cursor Task Prompt:**
> `sendLivekitRoomData` in `rwptms/libs/shared/src/utils/livekit.ts` calls `client.sendData(roomName, data, 1, ...)` at line 342. `1` is `DataPacket_Kind.LOSSY`; control messages such as `host_promoted` (which carries the new `hostSecret`), `host_changed`, mute and kick notices can be dropped under packet loss.
> Fix: import `DataPacket_Kind` from `livekit-server-sdk` (same lazy `require` style the file already uses if it avoids a hard import) and pass `DataPacket_Kind.RELIABLE` (`0`). Keep the function signature, default topic `'meeting.control'`, and `destinationIdentities` behavior unchanged. Add an optional `topic` guard: only allow topics from the contract list in `00-execution-order-and-contracts.md` section 3.1 if a constants file is introduced later; otherwise leave topics as-is.
> Non-goals: no payload changes.

**Acceptance Criteria:**
1. `sendData` is called with kind `0` / `DataPacket_Kind.RELIABLE`.
2. Existing callers compile without changes.
3. Unit test asserts the kind argument passed to the mocked client is RELIABLE.

---

### BE-04: Stamp server control packets and stop issuing host secrets to clients that cannot prove host identity
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-03 (server side; clients fixed in PT-02 / MT-02)
- **Roadmap:** Server-Authoritative Host Transfer + 15s Grace
- **Dependencies:** BE-03

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (`sendLivekitRoomData`)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`promoteSuccessorIfHostLeft`, lines 2285–2306: `host_promoted` payload with `hostSecret`)
- `[NEW] rwptms/libs/shared/src/contracts/meeting-control.contract.ts` (types + topics from the contracts file)

**Cursor Task Prompt:**
> Clients currently accept `meeting.control` packets from any participant (C-03), and the server sends the new host's `hostSecret` inside a LiveKit data packet (`meeting.service.ts:2285-2297`).
> Do: (1) create `meeting-control.contract.ts` exporting the topic constants and the server packet envelope `{ v: 1, type, origin: 'server', meetingId, seq, ts, ... }` exactly as defined in `00-execution-order-and-contracts.md` §3.2, plus legacy type aliases (`host_changed`, `host_promoted`). (2) Make `sendLivekitRoomData` add `v`, `origin: 'server'`, `ts` and a per-meeting monotonically increasing `seq` (Redis `INCR meeting:ctrl-seq:<meetingId>`, fall back to timestamp if Redis is down) without overwriting caller fields. (3) Stop rotating `hostSecretHash` on automatic promotion and stop putting `hostSecret` in data packets for automatic transfers: authorization must come from server-side role + LiveKit grants (BE-08/BE-09). Keep explicit hostSecret-based host routes working for the host who created the meeting. If removing the secret would break an existing client flow that reads `hostSecret` from `host_promoted`, keep the field only for the targeted successor and document it; list it as a contract note.
> Non-goals: do not change client code; do not remove existing `type` strings.

**Acceptance Criteria:**
1. Every packet sent via `sendLivekitRoomData` contains `origin: 'server'`, `v: 1`, `ts`, and increasing `seq`.
2. Existing `type` values are unchanged.
3. Automatic promotion no longer depends on delivering a secret over the data channel (authorization is by role/grants).
4. Contract types file exists and matches §3 of the contracts document.

---

### BE-05: Replace the monolithic Redis JSON session with atomic Redis structures
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-05
- **Roadmap:** Foundation for host transfer, presenter lock, hands, chat, bans
- **Dependencies:** None (do before BE-08, BE-12, BE-15, BE-17, BE-18, BE-21)

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (lines 227–305, 547–643: `addWaitingTicket`, `save`, `upsertDeviceSession`, `removeDeviceSession`, `pruneStaleDevices`)
- `rwptms/apps/meeting-svc/src/services/redis.service.ts` (add hash/list/Lua helpers if missing)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-session.lua.ts` (Lua scripts)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-session.service.spec.ts`

**Cursor Task Prompt:**
> `MeetingSessionService` stores the whole live meeting (participants, devices, waiting tickets, hands, chat, recording, moderation) in one JSON blob `meeting:session:<id>`. Every mutation — including the 30s heartbeat `touchDeviceSession` — does GET → parse → mutate → SET with no lock (C-05), so concurrent joins/leaves/heartbeats lose updates.
> Refactor storage to atomic structures while keeping the **public method signatures of `MeetingSessionService` unchanged** so callers (`meeting.service.ts`, `meeting-moderation.service.ts`, `chat.service.ts`) do not change:
> - `meeting:session:<id>:participants` HASH participantId → JSON
> - `meeting:session:<id>:devices` HASH sessionId → JSON, plus `meeting:session:<id>:identity` HASH livekitIdentity → sessionId
> - `meeting:session:<id>:waiting` HASH ticketId → JSON
> - `meeting:session:<id>:hands` HASH participantId → raisedAt
> - `meeting:session:<id>:chat` LIST (RPUSH + LTRIM to the current chat history cap)
> - `meeting:session:<id>:moderation` HASH / JSON for moderation + recording flags
> - `meeting:session:<id>:meta` HASH for organizationId, ended, purgeAt
> Use Lua scripts for multi-key transitions (e.g. remove device + decide whether the person fully left; heartbeat touch only updates `lastSeenAt` of one device field). Keep the existing TTL behavior on every key. Add lazy migration: on first access, if the legacy JSON key exists, convert it into the new structures atomically and delete it, so live meetings survive the deploy. `getOrCreate` may assemble a `MeetingLiveSession` view for read callers.
> Non-goals: no API response changes; no change to presence semantics beyond atomicity (ghost cleanup is BE-12).

**Acceptance Criteria:**
1. A concurrency test runs 50 parallel heartbeats + joins + leaves and ends with no lost participants or devices.
2. All existing `MeetingSessionService` callers compile unchanged.
3. A legacy JSON blob written by the old code is migrated on first read with identical content.
4. Heartbeat updates only the touched device field (no full-session rewrite).

---

### BE-06: Fix the `mode='switch'` webhook race that deletes the newly connected device
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-06
- **Roadmap:** Participant presence correctness (prerequisite for host-leave detection)
- **Dependencies:** BE-05

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (lines 1915–1938 switch registration; lines 2155–2179 `onLivekitIdentityLeft` device lookup)
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (lines 121–130 `primaryLivekitIdentity` / `additionalLivekitIdentity`; `getDeviceByIdentity`)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-identity-left.spec.ts`

**Cursor Task Prompt:**
> When a user switches devices (`joinMode === 'switch'`), the new session is registered with the same LiveKit identity `u:<userId>` (`primaryLivekitIdentity`, `meeting-session.service.ts:121-123`). LiveKit disconnects the old connection and fires `participant_left` for `u:<userId>`; `onLivekitIdentityLeft` (`meeting.service.ts:2155-2179`) looks up `getDeviceByIdentity(meetingId, 'u:<userId>')`, finds the **new** session, deletes it and sets `leftAt = NOW()`.
> Fix (choose the least invasive option that is backward compatible):
> - Preferred: store the LiveKit `participant.sid` on the device session when the participant connects (webhook `participant_joined` carries `participant.sid`), and in `participant_left` match by `sid`. If the leaving `sid` does not match the currently stored `sid` for that identity, ignore the event (it belongs to the displaced connection).
> - Alternative: pass the webhook `participant.sid`/`joinedAt` through from `meeting-http.controller.ts` and ignore `participant_left` events that arrive for an identity whose device session was (re)created after the event's connection start.
> Update the controller call site to pass the participant `sid` if needed. Keep identity formats unchanged so existing clients/Flutter keep working.
> Non-goals: do not change `additional` mode behavior; do not rename identities.

**Acceptance Criteria:**
1. Switch device A → B: B stays connected and in the roster after A's `participant_left` webhook arrives.
2. A real leave of the current device still marks the participant left.
3. Postgres `left_at` is not set for the switched-in device.
4. Unit tests cover: switch race, normal leave, additional device leave.

---

### BE-07: Parse every LiveKit identity type and route all host leaves to one handler
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-01
- **Roadmap:** Server-Authoritative Host Transfer + 15s Grace
- **Dependencies:** BE-05, BE-06

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`onLivekitIdentityLeft` lines 2135–2218; `promoteSuccessorIfHostLeft` lines 2224–2243; host identity minted as `host-${participant.id}` at lines 2833, 2847)
- `rwptms/apps/meeting-svc/src/entities/meeting-participant.entity.ts` (line 37: `user_id` uuid column; line 40 `taskio_identity_id`)
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (lines 132–142 `userIdFromLivekitIdentity`)
- `[NEW] rwptms/apps/meeting-svc/src/utils/livekit-identity.util.ts` (+ `.spec.ts`)

**Cursor Task Prompt:**
> Automatic host transfer never runs for real hosts (C-01):
> 1. Portal hosts have identity `u:<userId>`. In `promoteSuccessorIfHostLeft` (lines 2231–2243) `leftId` is `null` and `wasHost` is `false`, so it returns immediately.
> 2. Standalone Meet host identities (`host-<participantId>`) are not handled by `onLivekitIdentityLeft`: line 2139 handles only `guest-`, so `host-` identities fall through to lines 2205–2213 and run `WHERE user_id = 'host-<uuid>'` on the uuid column `meeting_participants.user_id`, throwing `invalid input syntax for type uuid`. The error is swallowed at `meeting-http.controller.ts:186`, so cleanup and promotion never run.
> Do: create `livekit-identity.util.ts` with `parseLivekitIdentity(identity)` returning `{ kind: 'portal_user' | 'portal_device' | 'guest' | 'meet_host' | 'legacy_user', userId?, sessionId?, participantId? }` for `u:<uid>`, `u:<uid>:s:<sid>`, `guest-<pid>`, `host-<pid>`, and bare legacy userId. In `onLivekitIdentityLeft`, resolve the participant row by participantId for `guest-`/`host-`, by device session for `u:` identities, and **never** pass a non-UUID string into a uuid column (validate with a UUID regex before querying). Determine "was host" from the participant row's `role`/meeting host fields for every identity kind, not from the prefix. Then call one `handleHostLeft(meetingId, participantId)` (implemented in BE-08).
> Non-goals: do not implement grace/successor selection here beyond calling the handler stub; no identity format changes.

**Acceptance Criteria:**
1. Portal host (`u:<uid>`) leaving triggers the host-left handler.
2. Standalone Meet host (`host-<pid>`) leaving no longer throws a uuid SQL error and triggers cleanup + host-left handler.
3. Guest (`guest-<pid>`) leave behavior unchanged.
4. Unit tests for the identity parser covering all prefixes and malformed input.

---

### BE-08: Server-authoritative host transfer with 15s grace, lock, deterministic successor and LiveKit grants
- **Priority/Wave:** Critical · Wave 0
- **Audit IDs:** C-07 (and completes C-01)
- **Roadmap:** Server-Authoritative Host Transfer + 15s Grace
- **Dependencies:** BE-03, BE-04, BE-05, BE-07

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`promoteSuccessorIfHostLeft`, lines 2245–2310)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-host.service.ts` (+ `.spec.ts`)
- `rwptms/apps/meeting-svc/src/services/meeting-moderation.service.ts` (`assertHost` — must recognize the promoted host and co-hosts)
- `rwptms/libs/shared/src/utils/livekit.ts` (add helpers to update participant permissions incl. `roomAdmin` and metadata, reusing `updateLivekitParticipantPermissions` lines 284–321 and `updateLivekitParticipantMetadata` lines 323–331)
- `[NEW] rwptms/apps/meeting-svc/src/database/migrations/<timestamp>-MeetingHostRoles.ts` (only if a `co_host` role value or original-host column is needed)

**Cursor Task Prompt:**
> Even when reached, host transfer is broken (C-07): `meeting.hostUserId` is never updated so `assertHost` blocks the promoted host; there is no grace period, so a 3-second Wi-Fi drop permanently demotes the host and rotates `hostSecretHash`; there is no lock, so two promotions can race; `joinedAt.localeCompare` has no tie-breaker and ignores co-hosts; LiveKit `roomAdmin`/`canPublishSources` are never updated.
> Implement `MeetingHostService` per `00-execution-order-and-contracts.md` §6.1:
> - Redis hash `meeting:host:<meetingId>`: `activeHostParticipantId`, `originalHostParticipantId`, `coHostParticipantIds`, `hostGraceUntil`, `version`.
> - `handleHostLeft`: if the leaving participant is the active host, set `meeting:host-grace:<meetingId>` with 15s TTL and schedule evaluation at T+15s (Redis key expiry via a polling/delayed job that is safe across multiple meeting-svc instances; document the mechanism). Broadcast RELIABLE `meeting.host_reconnecting { graceUntil }`.
> - If the host reconnects (join or `participant_joined`) before expiry, cancel the grace and broadcast `meeting.host_changed { reason: 'grace_cancelled' }`.
> - At expiry: `SET lock:host-transfer:<meetingId> 1 NX PX 5000`; verify with `listLivekitParticipants` that the host is truly absent; pick successor deterministically: connected co-hosts → authenticated org/Taskio users → guests, each ordered by `(joinedAt ASC, participantId ASC)`.
> - Apply: update participant roles in Postgres; for Portal hosts update `meeting.hostUserId` **only if** the successor has a workspace userId, otherwise keep `hostUserId` and authorize via participant role (make `assertHost` check the active host participant/role, not only `hostUserId`); write LiveKit metadata per §4.1 and grant `roomAdmin: true` + full `canPublishSources`; revoke admin from the previous host if still present; broadcast RELIABLE `meeting.host_changed`.
> - Original host returns: implement **automatic reclaim** (audit target design) — original becomes host, temporary host becomes co-host — behind config `MEET_ORIGINAL_HOST_RECLAIM=auto|manual` (default `auto`) because this is an open product question.
> - Concurrency: host leaves while someone joins; meeting ended during grace (cancel timer); two hosts transferred at once (lock).
> Add unit tests for successor ordering, tie-break, grace cancel, lock contention, and reclaim. Add an integration test: host leaves → 15s → new host assigned → original host returns.
> Non-goals: co-host management endpoints (BE-19); client UI.

**Acceptance Criteria:**
1. Host disconnect + reconnect within 15s → no transfer.
2. Host absent > 15s → exactly one successor chosen identically regardless of which instance evaluates; `assertHost` passes for the new host on moderation/lock/end.
3. Successor receives `roomAdmin` and updated metadata in LiveKit.
4. Original host returning regains host per policy; temporary host becomes co-host.
5. Unit + integration tests pass; `meeting.host_transfer` metric increments (wired in BE-25 if metrics land later).

---

### BE-09: Autoplay is client-only — backend contract support (no backend change required)
- **Priority/Wave:** Critical · Wave 0 (tracking only)
- **Audit IDs:** C-09
- **Roadmap:** Autoplay Audio Unlock (startAudio)
- **Dependencies:** None

**Files to touch:** none.

**Cursor Task Prompt:**
> C-09 (no `room.startAudio()` / `<StartAudio />`) is entirely a browser client issue, fixed in PT-01 and MT-01. No backend change is needed. Do not modify backend code for this item.

**Acceptance Criteria:**
1. No backend diff for C-09.

---

## Wave 1 — High-Priority Resilience & Must-Have Features

### BE-10: LiveKit production networking: host network / wider UDP range, TURN/TLS, noeviction Redis
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-02
- **Roadmap:** Reconnect / media reliability
- **Dependencies:** None

**Files to touch:**
- `rwptms/docker-compose.prod.yml` (lines 294 Redis policy; 405 TURN default; 420–421 UDP range; 461–473 ports/networks)
- `rwptms/livekit.yaml` (lines 8–9 port range)
- `rwptms/docs/deployment/meeting-collab-production-checklist.md` (document required firewall ports)

**Cursor Task Prompt:**
> Production LiveKit runs on the `rwptms_network` bridge, publishes only `50000-50200/udp` (201 ports), defaults `LIVEKIT_TURN_ENABLED=false`, and shares Redis with `--maxmemory-policy allkeys-lru`, which can evict LiveKit room state and meeting session keys (H-02).
> Do: (1) change the default UDP range to `50000-60000` in both the compose generator defaults and `livekit.yaml`, keeping them in sync; (2) set production default `LIVEKIT_TURN_ENABLED=true` only if cert dir variables exist, otherwise keep it configurable and document; (3) add `network_mode: host` as an opt-in profile or document it — do not silently break service discovery by container name; (4) move LiveKit + meeting session state to a Redis instance/database with `noeviction` (separate `redis-rtc` service is acceptable), or change policy to `noeviction` if no cache workloads share it — explain the choice in the PR description. Document firewall requirements (UDP 50000–60000, TCP 7881, TURN 5349/TCP, 3478/UDP).
> Non-goals: application code.

**Acceptance Criteria:**
1. `docker compose -f docker-compose.prod.yml config` renders the new range and Redis policy.
2. `livekit.yaml` and compose defaults agree on the port range.
3. Deployment checklist lists firewall ports and TURN settings.
4. Existing local dev compose still starts.

---

### BE-11: Parallelize the join path, cache policy/profile, and skip `CreateRoom` on live meetings
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-01
- **Roadmap:** Join latency
- **Dependencies:** BE-05

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`joinAuthenticated` lines 1593–1643; `issueLivekitJoin` lines 1795–2016; `resolveUserDisplay` lines 478–510)
- `rwptms/apps/meeting-svc/src/services/org-meet-policy.service.ts` (cache wrapper)

**Cursor Task Prompt:**
> `joinAuthenticated` runs 8+ sequential awaits before returning a LiveKit token: meeting PG → org policy PG → prune stale devices → devices again → NATS RPC to user-svc → participant find/save → upsert device → moderation → activePeopleCount → countInMeeting → `ensureLivekitRoom` (HTTP `CreateRoom` on every join) → token (H-01).
> Do: run independent reads with `Promise.all` (meeting+policy, devices, profile); cache org meet policy (TTL 60–300s, invalidate on policy update) and user display profile (TTL ~300s) in Redis; call `ensureLivekitRoom` only when the meeting is not yet `live` or when LiveKit reports the room missing; remove duplicate Redis reads of devices; record timing of each phase in structured logs (`join_phase_ms`). Keep the response shape identical (additive fields like `livekitWsUrl` already exist — do not rename).
> Non-goals: token grant changes (BE-17/BE-22), waiting room (BE-15).

**Acceptance Criteria:**
1. Joining a live meeting does not call LiveKit `CreateRoom`.
2. Independent reads run concurrently (verified by code review/log timings).
3. Join response is byte-compatible for existing fields.
4. Before/after join duration logged; unit test covers the live-room skip.

---

### BE-12: Reconcile stale devices with LiveKit and stop identity drift on secondary promotion
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-10
- **Roadmap:** Presence correctness
- **Dependencies:** BE-05, BE-06

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (`pruneStaleDevices` lines 629–643)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (secondary promotion lines 2116–2126)

**Cursor Task Prompt:**
> `pruneStaleDevices` deletes stale entries from `session.devices` without removing the user from `session.participants` or Postgres, leaving ghosts; `leaveDeviceSession` rewrites a promoted secondary device's Redis `identity` to `u:<uid>` (line 2119) without changing its real LiveKit identity `u:<uid>:s:<sid>` (H-10).
> Do: before pruning, compare against `listLivekitParticipants(room)`; only prune devices whose identity is absent in LiveKit; when a person's last device is pruned, remove them from participants and set `left_at`, and run host-left handling if they were host. Never rewrite `identity` of a device in Redis; mark the promoted device `role: 'primary'` only, and resolve "primary" by role, not by identity string.
> Non-goals: heartbeat interval changes.

**Acceptance Criteria:**
1. A crashed client disappears from roster/DB after stale prune only if absent from LiveKit.
2. Secondary device promoted to primary keeps its actual LiveKit identity in Redis.
3. Subsequent moderation targeting that user reaches the promoted device.
4. Unit tests for prune reconciliation and promotion.

---

### BE-13: Do not permanently end live meetings on `room_finished`; allow room recreation
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-12
- **Roadmap:** Reconnect Backoff + LiveKit Restart Recovery
- **Dependencies:** BE-01, BE-08

**Files to touch:**
- `rwptms/apps/meeting-svc/src/meeting-http.controller.ts` (`room_finished` lines 193–201)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`endAsSystem`, `ensureLivekitRoom`)

**Cursor Task Prompt:**
> A LiveKit node restart or the 60s empty `departureTimeout` fires `room_finished`, and the handler sets the meeting `status = 'ended'` permanently via `endAsSystem` (H-12), so participants cannot reconnect.
> Do: on `room_finished`, end the meeting only if it was explicitly ended by a host/system (check an `endedByHost`/status flag) or its scheduled `endsAt` has passed and no device sessions are active. Otherwise mark the LiveKit room as "needs recreation" (Redis flag), keep `status = 'live'`, and let the next join/rejoin call `ensureLivekitRoom`. Log `room_finished_ignored` vs `room_finished_ended`.
> Non-goals: client reconnect logic (PT-06, MT-07).

**Acceptance Criteria:**
1. Restarting LiveKit during a live meeting does not set `status = 'ended'`.
2. Participants can rejoin and the room is recreated.
3. Host "End for all" still ends the meeting permanently.
4. Unit test for each branch.

---

### BE-14: Token TTL + refresh endpoint for long meetings and reconnects
- **Priority/Wave:** High (audit Low L-03) · Wave 1
- **Audit IDs:** L-03, supports H-09
- **Roadmap:** Reconnect Backoff + LiveKit Restart Recovery
- **Dependencies:** BE-08

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (token creation lines 85–105)
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts`, `meet.controller.ts`, `public-meeting.controller.ts`
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts`

**Cursor Task Prompt:**
> LiveKit tokens rely on the SDK default 6h TTL and there is no refresh flow (L-03).
> Do: set an explicit TTL (e.g. 6h, configurable `LIVEKIT_TOKEN_TTL`) and return `tokenExpiresAt` additively in join responses. Add `POST /v1/meetings/:id/token/refresh` (workspace JWT + sessionId), `POST /v1/meet/:...` equivalent for Meet JWT, and `POST /v1/public/meetings/:joinToken/token/refresh` (guest participant proof: participantId + ticket/session secret). Refresh re-computes role/grants from current server state (host/co-host/share policy/ban list) and refuses banned or ended meetings. Document in `rwptms/docs/api/31-meetings-frontend-integration.md`.
> Non-goals: changing identity format.

**Acceptance Criteria:**
1. Join responses include `tokenExpiresAt` and keep all existing fields.
2. Refresh returns a token reflecting the caller's current role and grants.
3. Banned participants and ended meetings get 403 with the contract error codes.
4. All three host/client auth types can refresh.

---

### BE-15: Fix waiting-room polling for TASKIO_USER and make admitted tickets single-use
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-08
- **Roadmap:** Waiting room reliability
- **Dependencies:** BE-05

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (`pollWaiting` lines 3034–3113)
- `rwptms/apps/gateway/src/controllers/meeting/public-meeting.controller.ts` (waiting poll routes lines 358, 438)

**Cursor Task Prompt:**
> `pollWaiting` handles guests, but admitted `TASKIO_USER` tickets (`isGuest: false`, `userId: null`) fall into the branch that throws `INVALID_STATE` when `!ticket.userId` (lines 3096–3098). Admitted tickets are also never marked redeemed and the poll has no caller authentication, so anyone holding a ticketId can mint tokens repeatedly (H-08).
> Do: support Taskio identity tickets via `taskioIdentityId` (issue the same join the Taskio Meet flow issues); generate a random `ticketSecret` when the ticket is created, return it to the waiting client (additive field), and require it on poll; after the first successful token issue mark the ticket `redeemed` atomically (Lua) and return the same join payload only to the same caller within a short window, otherwise `WAITING_TICKET_REDEEMED`. Keep existing response fields.
> Non-goals: admit/deny host routes.

**Acceptance Criteria:**
1. An admitted Taskio Meet signed-in user receives a join token instead of `INVALID_STATE`.
2. Polling without the ticket secret is rejected.
3. A second poll after redemption does not mint a new token.
4. Guest flow unchanged.

---

### BE-16: Harden rate limiting on join and replace unsalted SHA-256 passcodes
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-13
- **Roadmap:** Security
- **Dependencies:** None

**Files to touch:**
- `rwptms/apps/gateway/src/controllers/meeting/public-meeting.controller.ts` (throttles lines 342, 398)
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts` (`join` line 380, `join-by-code` line 119)
- `rwptms/libs/shared/src/utils/livekit.ts` (`generatePasscode`/`hashPasscode`/`verifyPasscode` lines 190–201)

**Cursor Task Prompt:**
> Public join allows 240 requests/min, authenticated join has no throttle, and 6-digit passcodes are stored as unsalted SHA-256 compared with `===` (H-13).
> Do: lower public join throttle to ~20/min per IP (configurable) and add throttle to authenticated join and join-by-code; add per-meeting failed-passcode lockout in Redis (e.g. 5 failures / 10 min → `PASSCODE_LOCKED`). Store new passcodes as salted scrypt (or HMAC with server secret) with a version prefix; verify with `crypto.timingSafeEqual`; keep verifying legacy SHA-256 hashes and upgrade them on successful verification. `generatePasscode` should use the full 000000–999999 range only if product allows leading zeros; otherwise keep range.
> Non-goals: changing passcode length in UI.

**Acceptance Criteria:**
1. The 21st public join attempt within a minute from one IP gets 429.
2. Existing passcodes still verify; after success they are stored in the new format.
3. Comparison is timing-safe.
4. Repeated wrong passcodes lock that meeting for the caller temporarily.

---

### BE-17: Screen-share policy in LiveKit grants + single-presenter lock with takeover
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-04
- **Roadmap:** Screen Share Policy + Single Presenter Lock
- **Dependencies:** BE-03, BE-05, BE-08

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (`canPublishSources` lines 91–102; `updateLivekitParticipantPermissions` lines 284–321 — currently always includes `SCREEN_SHARE`)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (token grants at lines 1984–1986, 2548–2550)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-screen-share.service.ts` (+ spec)
- `rwptms/apps/meeting-svc/src/meeting-http.controller.ts` (webhooks `track_published`, `track_unpublished`, `participant_left`)
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts`, `meet.controller.ts`, `public-meeting.controller.ts` (claim/release/policy/stop routes)
- `rwptms/apps/meeting-svc/src/entities/meeting.entity.ts` (settings JSON: `screenSharePolicy`)

**Cursor Task Prompt:**
> `canPublishSources` never restricts `SCREEN_SHARE`/`SCREEN_SHARE_AUDIO`, and nothing prevents two people sharing at once (H-04).
> Implement §6.2 of the contracts file: add `settings.screenSharePolicy: 'everyone' | 'host_cohosts' | 'host_only'` (default `everyone`) and `allowScreenShareTakeover`; compute `canPublishSources` server-side at token issue, refresh, role change and mute-policy change (central helper used by all grant sites, preserving mic rules from BE-22). Add `POST .../screen-share/claim` and `/release` backed by Redis `meeting:presenter:<meetingId>` with Lua compare-and-set; takeover by host/co-host sends RELIABLE `meeting.screen_share.stop` to the previous presenter and unpublishes/mutes their screen track server-side; add `POST .../screen-share/stop` (host/co-host) and `PATCH .../screen-share/policy`. On `track_unpublished` (screen share) or `participant_left` of the presenter, release the lock and broadcast `meeting.presenter_changed`. On `track_published` of a screen share by a non-presenter, stop that track server-side. Expose `activePresenterIdentity` in room metadata (§4.2). Mirror routes for all three host auth types.
> Non-goals: client UI; recording layout.

**Acceptance Criteria:**
1. With `host_only`, a participant token lacks `SCREEN_SHARE` sources and LiveKit rejects publishing.
2. Two simultaneous claims → exactly one succeeds; the other gets `SCREEN_SHARE_BUSY`.
3. Host takeover stops the previous presenter and broadcasts `meeting.presenter_changed`.
4. Presenter disconnect releases the lock within the webhook latency.
5. Unit tests for policy matrix and lock races.

---

### BE-18: Fix kick (notify first, all devices) and add ban + unban with rejoin blocking
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-05
- **Roadmap:** Co-Host Role + Kick & Ban UI/API
- **Dependencies:** BE-03, BE-05, BE-08

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting-moderation.service.ts` (`kickParticipant` lines 457–511)
- `rwptms/apps/gateway/src/controllers/meeting/meeting-features.controller.ts` (kick route line 749)
- `rwptms/apps/gateway/src/controllers/meeting/public-meeting.controller.ts`, `meet.controller.ts` (no kick routes today)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (join paths: ban check)
- `[NEW] rwptms/apps/meeting-svc/src/database/migrations/<timestamp>-MeetingBans.ts` + `[NEW] rwptms/apps/meeting-svc/src/entities/meeting-ban.entity.ts` (durable ban record; Redis set as hot cache)

**Cursor Task Prompt:**
> `kickParticipant` removes the LiveKit participant (line 486) before sending `meeting.participant_kicked` (line 491), so the notice is never delivered; it only removes `live.identity`, leaving secondary devices (`u:<uid>:s:<sid>`) connected; it records no ban so kicked users rejoin immediately; and it is not exposed for public hostSecret hosts or Meet JWT hosts (H-05).
> Do: send RELIABLE `meeting.participant_kicked` to all identities of the target first, then remove **every** LiveKit identity belonging to that participant (primary + secondary devices). Add `ban: boolean` to kick; when true, store the ban keyed by userId / taskioIdentityId / guest participant identity in Redis set `meeting:bans:<meetingId>` and persist to `meeting_bans`. Check bans in every join path and token refresh → `PARTICIPANT_BANNED`. Add `GET .../bans` and `DELETE .../bans/:banId`. Allow co-hosts to kick/ban participants but not host/co-hosts; nobody can kick the host. Expose kick/ban for `/v1/meetings/:id/moderation/kick`, `/v1/meet/meetings/:meetingId/moderation/kick`, `/v1/public/meetings/host/:meetingId/moderation/kick` with the proper auth for each.
> Non-goals: UI.

**Acceptance Criteria:**
1. Kicked user receives the kicked notice before disconnection.
2. All devices of the kicked user are disconnected.
3. A banned user/guest cannot rejoin or refresh a token until unbanned.
4. Meet JWT hosts and public hostSecret hosts can kick/ban.
5. Unit tests for ordering, multi-device removal, and ban enforcement.

---

### BE-19: Co-host role: promote/demote, authorization, metadata and grants
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-05 (related; audit §6 notes "no Co-host role exists anywhere in backend or UI")
- **Roadmap:** Co-Host Role + Kick & Ban UI/API
- **Dependencies:** BE-08

**Files to touch:**
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-cohost.service.ts` (+ spec)
- `rwptms/apps/meeting-svc/src/services/meeting-moderation.service.ts` (`assertHost` → `assertHostOrCoHost`)
- `rwptms/apps/meeting-svc/src/constants/meeting.enums.ts` (participant role values)
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts`, `meet.controller.ts`, `public-meeting.controller.ts`

**Cursor Task Prompt:**
> There is no co-host role. Add host-only `POST .../co-hosts` `{ participantId }` and `DELETE .../co-hosts/:participantId` for all three host auth types. Persist co-host on the participant row role (add `co_host` value if the column is an enum/varchar — keep existing values), store in `meeting:host:<meetingId>.coHostParticipantIds`, update LiveKit metadata `role: 'co_host'` and grant `roomAdmin: true` (keep publishing rules). Co-hosts may admit/deny waiting users, mute, kick/ban participants, stop screen share, manage polls; only the host may end for all, assign co-hosts, or change lock/join-before-host. Co-hosts are first in host succession (BE-08). Broadcast RELIABLE `meeting.role_changed`. Co-host role persists across reconnects of the same participant.
> Non-goals: UI badges.

**Acceptance Criteria:**
1. Host can promote/demote co-hosts; non-hosts cannot.
2. Co-host passes moderation authorization but cannot end the meeting for all.
3. Co-host reconnect keeps the role.
4. When host leaves > 15s, a connected co-host is chosen first.

---

### BE-20: Batch `muteAll` LiveKit calls
- **Priority/Wave:** High · Wave 1
- **Audit IDs:** H-06
- **Roadmap:** Moderation performance
- **Dependencies:** None

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting-moderation.service.ts` (`applyMuteToIdentity` lines 203–225; `muteAll` loop lines 282–292)

**Cursor Task Prompt:**
> `muteAll` calls `applyMuteToIdentity` per participant, and each call runs `listLivekitParticipants` again (lines 203–205), i.e. O(N) sequential `ListParticipants` RPCs (H-06).
> Do: fetch `listLivekitParticipants` once before the loop, build an identity → mic track map, then run `mutePublishedTrack` + permission updates with bounded concurrency (e.g. 5). Skip host and co-hosts. Keep audit recording and the broadcast unchanged.
> Non-goals: UI.

**Acceptance Criteria:**
1. `muteAll` performs one `ListParticipants` call regardless of participant count.
2. All non-host/co-host microphones are muted.
3. A failure muting one participant does not abort the rest (logged).

---

### BE-21: Real-time chat broadcast, raise hand and reactions relay with persistence/hydration
- **Priority/Wave:** Medium (audit) · Wave 1 (Must-have roadmap)
- **Audit IDs:** M-01, M-02 (server hydration), M-03
- **Roadmap:** Real-Time Chat & Raise Hand (LiveKit Data)
- **Dependencies:** BE-03, BE-05

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/chat.service.ts`
- `rwptms/apps/meeting-svc/src/services/engagement.service.ts` (if reactions/hands are tracked there)
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (hands hash)
- `rwptms/apps/gateway/src/controllers/meeting/meeting-features.controller.ts` (chat routes lines 65, 88), `public-meeting.controller.ts` (chat routes lines 455, 476)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-reactions.service.ts`

**Cursor Task Prompt:**
> Standalone Meet polls chat every 4s and its reactions/raise hand are local-only (M-01, M-03); Portal raise hand trusts payload sender and late joiners miss raised hands (M-02).
> Do: after persisting a chat message (existing POST routes), broadcast RELIABLE `meeting.chat.message` on topic `meeting.chat` with the stored message (id, sender identity/name, body, createdAt, replyTo). Keep GET chat for history/hydration. Add `POST .../hands` `{ raised: boolean }` (all auth types) that writes `meeting:session:<id>:hands` keyed by the **authenticated** participant and broadcasts `meeting.hand_changed`; add `POST .../reactions` `{ emoji }` (validate against an allow-list, rate limit ~5/s) broadcasting `meeting.reaction`. Allow clients to publish `meeting.intent.*` on topic `meeting.intent`; if you add a LiveKit webhook or data path for intents, derive sender from the participant, never from payload. Include `handsRaised` in join responses / room metadata hydration (§5). Add host `POST .../hands/lower-all`.
> Non-goals: client rendering.

**Acceptance Criteria:**
1. Posting chat persists and produces a RELIABLE `meeting.chat.message` packet to the room.
2. Raised hands survive reconnect and are returned to late joiners.
3. Hand/reaction sender is always the authenticated/LiveKit participant, not payload data.
4. Existing chat GET/POST contracts unchanged.

---

### BE-22: Exempt hosts/co-hosts from mic lock and enforce `muteOnEntry`
- **Priority/Wave:** High / Medium · Wave 1 (mic lock) — include M-04 here since both touch the same grant/mediaDefaults code
- **Audit IDs:** H-07, M-04
- **Roadmap:** Moderation correctness
- **Dependencies:** BE-08, BE-19

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (lines 1984–1986 and 2548–2550 mic restriction; `mediaDefaults` lines 2017–2020; setting default line 721)

**Cursor Task Prompt:**
> When `allowParticipantsToUnmute === false`, joining participants get `canPublishSources` without microphone even if they are the host (H-07). `settings.muteOnEntry` is stored (line 721) but never applied to `mediaDefaults` (lines 2017–2020) (M-04).
> Do: compute grants through one helper that exempts host and co-hosts from mic restriction and applies screen-share policy (BE-17). When `muteOnEntry` is true, return `mediaDefaults.microphone = false` for non-host/co-host joiners (keep `additional` device behavior all-off).
> Non-goals: client enforcement beyond respecting `mediaDefaults`.

**Acceptance Criteria:**
1. Host rejoining a mic-locked meeting can unmute.
2. Participants still cannot unmute when policy forbids it.
3. `muteOnEntry: true` → non-host join response has microphone default false.

---

## Wave 2 — Medium Audit Fixes & Should-Have Features

### BE-23: Join-Before-Host and End-for-All for all host types (incl. Meet JWT hosts)
- **Priority/Wave:** Medium · Wave 2
- **Audit IDs:** M-05 (backend part: signed-in Meet hosts blocked from lock/end)
- **Roadmap:** Join-Before-Host & End-for-All (all host types)
- **Dependencies:** BE-08, BE-19

**Files to touch:**
- `rwptms/apps/gateway/src/controllers/meeting/meet.controller.ts` (has waiting + moderation routes lines 223–337, but no lock/unlock/end)
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts` (lock/unlock/end lines 519–632)
- `rwptms/apps/gateway/src/controllers/meeting/public-meeting.controller.ts` (host lock/unlock/end lines 200–234)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (join gating)

**Cursor Task Prompt:**
> Signed-in Taskio Meet hosts cannot lock or end meetings because `/v1/meet/*` exposes no lock/end routes (M-05). Join-before-host is not a setting.
> Do: add `POST /v1/meet/meetings/:meetingId/lock`, `/unlock`, `/end` guarded by `meet-jwt-auth.guard.ts` and host/co-host authorization (end: host only). Add `settings.joinBeforeHost: boolean` (default true to preserve current behavior) — when false and no host/co-host is present, non-host joiners receive `{ status: 'waiting_for_host' }` (additive status) and are admitted automatically via RELIABLE `meeting.join_before_host.admitted` when a host/co-host joins. Broadcast `meeting.ended` before deleting the LiveKit room on end-for-all. Keep lock semantics: locked meeting blocks new joins with `MEETING_LOCKED`.
> Non-goals: client screens.

**Acceptance Criteria:**
1. Meet JWT host can lock, unlock and end their meeting.
2. `joinBeforeHost: false` holds participants until a host/co-host joins, then admits all.
3. End-for-all disconnects everyone and marks the meeting ended.
4. Existing Portal and public host routes unchanged.

---

### BE-24: Live captions / transcription ingestion, transcript storage and MoM job
- **Priority/Wave:** Should-have · Wave 2
- **Audit IDs:** Gap analysis §9
- **Roadmap:** Live Captions / Transcription & MoM Pipeline
- **Dependencies:** BE-03, BE-08

**Files to touch:**
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-transcription.service.ts`
- `[NEW] rwptms/apps/meeting-svc/src/entities/meeting-transcript-segment.entity.ts`
- `[NEW] rwptms/apps/meeting-svc/src/entities/meeting-minutes.entity.ts`
- `[NEW] rwptms/apps/meeting-svc/src/database/migrations/<timestamp>-MeetingTranscriptsAndMinutes.ts`
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-mom-job.service.ts`
- `rwptms/apps/gateway/src/controllers/meeting/meeting-features.controller.ts` and Meet/public controllers (routes)
- `rwptms/docker-compose.prod.yml` (optional transcription agent service, behind profile)
- `[NEW] rwptms/docs/api/37-meeting-transcription-mom.md`

**Cursor Task Prompt:**
> Live captions/transcription and minutes-of-meeting (MoM) are not built. Design per §7 of the contracts file.
> Do: host/co-host `POST .../transcription/start|stop` that dispatches a LiveKit agent (Agent dispatch API) or records intent for an external STT worker; secure worker ingestion `POST /v1/internal/meetings/:id/transcript-segments` authenticated by a service key (final segments persisted with speaker identity, start/end ms, language, text; interim segments only broadcast). Broadcast RELIABLE `meeting.caption` on `meeting.captions`. `GET .../transcript` (participants per policy; default host/co-host + org members). On meeting end, enqueue an async MoM job (NATS JetStream or existing queue pattern) that summarizes transcript + chat into summary, decisions, action items; store in `meeting_minutes`; `GET .../minutes`. If no STT provider is configured, endpoints return `TRANSCRIPTION_UNAVAILABLE` and nothing breaks. Keep provider choice configurable (`MEET_STT_PROVIDER`).
> Non-goals: building the STT model; client overlay.

**Acceptance Criteria:**
1. Migration creates transcript and minutes tables with meeting FK and indexes.
2. Worker ingestion rejects requests without the service key.
3. Final segments are persisted and broadcast; interim segments are broadcast only.
4. Ending a meeting with transcription produces a minutes record asynchronously.
5. Without STT config, meetings work normally.

---

### BE-25: Structured RTC logs, metrics and tests
- **Priority/Wave:** Medium · Wave 2
- **Audit IDs:** M-08
- **Roadmap:** Observability for all features
- **Dependencies:** BE-08, BE-11, BE-13

**Files to touch:**
- `rwptms/apps/meeting-svc/` (only 2 spec files today: `meeting-svc.controller.spec.ts`, `utils/meeting-recurrence.spec.ts`)
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-metrics.service.ts`
- `rwptms/apps/ws-gateway/src/metrics.service.ts` (reuse existing metrics pattern if Prometheus is used there)
- `[NEW] rwptms/apps/meeting-svc/test/host-transfer.integration.spec.ts`

**Cursor Task Prompt:**
> meeting-svc has almost no tests and no RTC metrics (M-08). Add metrics: `meeting_join_duration_ms` (histogram, label join type), `meeting_time_to_first_media_ms` (from a client telemetry endpoint `POST .../telemetry` accepting `ttfmMs`, `reconnects`), `meeting_reconnect_total`, `meeting_host_transfer_total` (label reason), `meeting_webhook_rejected_total`. Emit structured JSON logs with `meetingId`, `participantId`, `identity`, `event`. Add unit tests for host transfer and token grants, and the integration test host leaves → new host → original host returns. Expose metrics on an internal endpoint only.
> Non-goals: dashboards.

**Acceptance Criteria:**
1. Metrics endpoint lists the four required metric families.
2. Integration test passes against the test DB/Redis (or documented mocks).
3. Logs for join/leave/host transfer are JSON with meetingId.

---

### BE-26: Signaling warmup metadata — return `livekitWsUrl` in meeting detail
- **Priority/Wave:** Medium · Wave 2
- **Audit IDs:** M-07 (backend support)
- **Roadmap:** Join latency
- **Dependencies:** None

**Files to touch:**
- `rwptms/apps/gateway/src/controllers/meeting/meeting.controller.ts` (`GET :id` line 193)
- `rwptms/apps/meeting-svc/src/services/meeting.service.ts` (meeting detail serializer)

**Cursor Task Prompt:**
> Portal lobby warmup never receives the LiveKit WS URL (M-07). If `GET /v1/meetings/:id` does not already return `livekitWsUrl`, add it additively (public URL only, never keys). Verify first; if present, just document it.
> Non-goals: client change (PT-12).

**Acceptance Criteria:**
1. Meeting detail response includes `livekitWsUrl`.
2. No secrets exposed.

---

## Wave 3 — Low Cleanup & Nice-to-Have Features

### BE-27: Bound or remove the in-memory session fallback map
- **Priority/Wave:** Low · Wave 3
- **Audit IDs:** L-01
- **Roadmap:** Stability
- **Dependencies:** BE-05

**Files to touch:**
- `rwptms/apps/meeting-svc/src/services/meeting-session.service.ts` (lines 147, 295 `memoryFallback`)

**Cursor Task Prompt:**
> `memoryFallback` is an unbounded `Map` (L-01). Replace it with a bounded TTL/LRU cache (max entries + TTL) used only in non-production, or remove it and surface Redis errors. Ensure no stale fallback shadows Redis after recovery.

**Acceptance Criteria:**
1. Fallback size is bounded or removed.
2. Redis recovery does not serve stale fallback data.

---

### BE-28: Memoize `RoomServiceClient`
- **Priority/Wave:** Low · Wave 3
- **Audit IDs:** L-02
- **Roadmap:** Performance
- **Dependencies:** None

**Files to touch:**
- `rwptms/libs/shared/src/utils/livekit.ts` (lines 128, 175, 256)

**Cursor Task Prompt:**
> Each helper constructs `new RoomServiceClient()` per call (L-02). Memoize one client per config key (`httpUrl|apiKey`) in a module-level map and reuse it.

**Acceptance Criteria:**
1. Repeated calls with the same config reuse one client instance.
2. Behavior unchanged.

---

### BE-29: Breakout rooms API, sub-room token minting, broadcast and return-to-main
- **Priority/Wave:** Nice-to-have · Wave 3
- **Audit IDs:** Gap analysis §9
- **Roadmap:** Breakout Rooms
- **Dependencies:** BE-08, BE-14, BE-19

**Files to touch:**
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-breakout.service.ts` (+ spec)
- `[NEW] rwptms/apps/meeting-svc/src/entities/meeting-breakout.entity.ts`
- `[NEW] rwptms/apps/meeting-svc/src/database/migrations/<timestamp>-MeetingBreakouts.ts`
- Gateway meeting controllers (all three auth types)
- `rwptms/apps/meeting-svc/src/meeting-http.controller.ts` (sub-room webhooks mapping)

**Cursor Task Prompt:**
> Breakout rooms are not built. Implement §7: host/co-host create N breakouts (manual/auto assign), open (mint per-participant tokens for `<mainRoom>-bo-<k>` reusing grant computation), move participant, broadcast message to all breakouts (`meeting.breakout.broadcast`), timer with warning, close → participants get `meeting.breakout.closed` and rejoin main via `POST .../breakouts/return` (fresh main-room token). Presence in breakouts must not trigger host-left/meeting end of the main meeting; map sub-room webhooks back to the parent meeting. Persist assignments for reconnect.
> Non-goals: client UI.

**Acceptance Criteria:**
1. Opening breakouts returns each assigned participant a token for their sub-room only.
2. Closing breakouts returns everyone to the main room without ending the meeting.
3. Host leaving the main room while breakouts are open follows the normal host-transfer rules.
4. Broadcast reaches all breakout rooms.

---

### BE-30: Polls & Q&A persistence and real-time events
- **Priority/Wave:** Nice-to-have · Wave 3
- **Audit IDs:** Gap analysis §9
- **Roadmap:** Polls & Q&A
- **Dependencies:** BE-03, BE-19

**Files to touch:**
- `[NEW] rwptms/apps/meeting-svc/src/services/meeting-polls.service.ts` (+ spec)
- `[NEW] rwptms/apps/meeting-svc/src/entities/meeting-poll.entity.ts`, `meeting-poll-vote.entity.ts`, `meeting-question.entity.ts`
- `[NEW] rwptms/apps/meeting-svc/src/database/migrations/<timestamp>-MeetingPollsAndQuestions.ts`
- Gateway meeting controllers (all three auth types)

**Cursor Task Prompt:**
> Polls & Q&A are not built. Implement §7: host/co-host create/launch/close polls (single/multi choice, anonymous option); participants vote once (enforce unique participant per poll); broadcast RELIABLE `meeting.poll.*` on `meeting.polls` (results only when allowed). Q&A: submit question (optionally anonymous), upvote once per participant, host answer/dismiss; broadcast `meeting.qa.*`. Include polls/Q&A in MoM export when present. Authorize moderation actions server-side.
> Non-goals: client UI.

**Acceptance Criteria:**
1. A participant cannot vote twice on the same poll.
2. Non-host/co-host cannot launch or close polls.
3. Events are broadcast reliably and state is retrievable via GET for late joiners.
4. Anonymous polls never expose voter identities.
