# Taskio Meet — DevOps setup (public create + migration)

**Audience:** DevOps / platform  
**Goal:** Ship Google Meet–style **no-login create/join** on `meet.taskio.digital` without removing portal JWT meetings.

Related:

- API: [30-meetings.md](../api/30-meetings.md) (Public endpoints)
- FE app: [taskio-meet-standalone-frontend.md](../frontend/apps/meeting-svc/taskio-meet-standalone-frontend.md)
- Org policy: [meet-org-admin-settings.md](../frontend/apps/meeting-svc/meet-org-admin-settings.md)
- Broader meeting stack: [meeting-collab-production-checklist.md](./meeting-collab-production-checklist.md)

---

## 0) What this release adds

| Area | Change |
|------|--------|
| DB | Migration `PublicMeetHost1765100000000` on **meeting** database |
| API | `POST /v1/public/meetings/instant` (no JWT) + host controls via `hostSecret` |
| Portal | **Unchanged** — `POST /v1/meetings` / `POST /v1/meetings/instant` still JWT |
| FE | Separate SPA `taskio-meet` (e.g. `https://meet.taskio.digital`) |
| Synthetic org | Personal Meet org id `00000000-0000-4000-a000-000000000001` (created at runtime) |

Instant meetings default **waiting room on**. Host UI must call public waiting admit APIs with `hostSecret`.

---

## 1) Prerequisites

- `gateway`, `meeting-svc`, `nats`, `postgres-meeting`, `redis`, **LiveKit** healthy
- Backend image / checkout that includes:
  - `apps/meeting-svc/src/database/migrations/1765100000000-PublicMeetHost.ts`
  - NATS patterns `meeting.create_public_instant`, `meeting.host_claim`
- DNS / TLS for Meet SPA (recommended: `meet.taskio.digital`)

---

## 2) Database migration (required)

### 2.1 What the migration does

On DB `rwptms_meeting` (or your `MEETING_DB_URL` database):

1. `meetings.host_user_id` → **nullable** (personal / no-login hosts)
2. Add `meetings.host_secret_hash VARCHAR(128)` (nullable)
3. Create table `personal_meet_orgs` (`organization_id` unique)

Migration name: **`PublicMeetHost1765100000000`**  
File: `apps/meeting-svc/src/database/migrations/1765100000000-PublicMeetHost.ts`

### 2.2 Run (Compose / ops profile)

From repo `rwptms/` with production env file:

```bash
# Preferred — one-shot migrations container (prod compose)
docker compose --profile ops --env-file .env.production \
  -f docker-compose.prod.yml run --rm migrations

# Or meeting DB only (local / bastion with Node)
pnpm migration:run:meeting-svc
```

Equivalent TypeORM CLI:

```bash
bash ./scripts/typeorm-cli.sh migration:run \
  -d apps/meeting-svc/src/database/typeorm.config.ts
```

### 2.3 Verify

```sql
-- Connected to meeting DB
SELECT column_name, is_nullable
FROM information_schema.columns
WHERE table_name = 'meetings'
  AND column_name IN ('host_user_id', 'host_secret_hash');

-- expect: host_user_id YES, host_secret_hash YES

SELECT to_regclass('public.personal_meet_orgs');
-- expect: personal_meet_orgs

SELECT name FROM migrations
WHERE name LIKE '%PublicMeetHost%'
ORDER BY id DESC
LIMIT 5;
```

### 2.4 Rollback (only if required)

```bash
pnpm migration:revert:meeting-svc
```

**Caution:** revert fills null `host_user_id` with a placeholder UUID and drops `host_secret_hash` / `personal_meet_orgs`. Do not revert after personal meetings are in production use without a data plan.

---

## 3) Environment variables

Update **gateway** + **meeting-svc** (and any process that builds join URLs).

### 3.1 Required for Meet SPA

```env
# Join links in API responses / emails must open Taskio Meet (not only portal)
PUBLIC_APP_URL=https://meet.taskio.digital

# Exact browser origins (scheme + host + port). Add Meet SPA alongside portal.
CORS_ORIGINS=https://portal.taskio.digital,https://meet.taskio.digital,https://admin.taskio.digital
WS_CORS_ORIGINS=https://portal.taskio.digital,https://meet.taskio.digital
```

If you use host-zone CORS (`CORS_BASE_HOST` / `ROOT_DOMAIN=taskio.digital`), apex + one subdomain (e.g. `https://meet.taskio.digital`) is already allowed — still set exact `CORS_ORIGINS` when you need non-zone origins or IP:ports.

### 3.2 Local Meet Vite → staging API

`CORS_BASE_HOST=staging.taskio.digital` does **not** allow `http://localhost:5174`. When developing Meet locally against `https://api.staging…`, add the exact Vite origin on the **staging gateway**:

```env
# Keep existing staging SPA origins, then append local Meet:
CORS_ORIGINS=https://portal.staging.taskio.digital,https://meet.taskio.digital,http://localhost:5173,http://localhost:5174
WS_CORS_ORIGINS=https://portal.staging.taskio.digital,https://meet.taskio.digital,http://localhost:5173,http://localhost:5174
```

Then recreate gateway:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  up -d --force-recreate gateway
```

Smoke-check preflight:

```bash
curl -i -X OPTIONS 'https://api.staging.taskio.digital/v1/public/meetings/instant' \
  -H 'Origin: http://localhost:5174' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
# expect: Access-Control-Allow-Origin: http://localhost:5174
```

Fully local backend (Compose) example:

```env
PUBLIC_APP_URL=http://localhost:5174
CORS_ORIGINS=http://localhost:5173,http://localhost:5174
WS_CORS_ORIGINS=http://localhost:5173,http://localhost:5174
```

`.env.docker` in this repo already includes `http://localhost:5174` for Compose local.

### 3.3 LiveKit (unchanged but mandatory)

Browsers need a reachable LiveKit:

```env
LIVEKIT_API_KEY=...
LIVEKIT_API_SECRET=...
# Browsers — LiveKit host only (NOT ws.* Socket.IO). Staging sample: wss://rtc.staging.taskio.digital
LIVEKIT_WS_URL=wss://rtc.staging.taskio.digital
LIVEKIT_HTTP_URL=http://livekit:7880      # internal for meeting-svc / RoomService
```

Do **not** set `LIVEKIT_WS_URL` to `wss://ws.staging…` — that is the app Socket.IO gateway. LiveKit serves `/rtc`; Socket.IO does not → browser gets **404** / CORS / `could not establish signal connection`.

Webhook target remains meeting-svc HTTP, e.g. `http://meeting-svc:3014/livekit/webhook` (or host-gateway equivalent).

> `sha256 checksum of body does not match` warnings usually mean webhook secret/key mismatch or a proxy altering the body. Fix keys; warnings alone do not block create/join if REST LiveKit APIs work.

### 3.4 Meet SPA build env (frontend deploy)

```env
VITE_API_BASE_URL=https://api.yourdomain.com/v1
VITE_WS_URL=https://ws.yourdomain.com
VITE_APP_URL=https://meet.taskio.digital
VITE_PORTAL_URL=https://portal.taskio.digital
```

---

## 4) Deploy / restart order

1. Deploy backend code that includes the migration + public create handlers  
2. Run **meeting** migration (§2)  
3. Set env (§3)  
4. Restart at least:

```bash
docker compose -f docker-compose.prod.yml up -d --force-recreate \
  meeting-svc gateway
# if CORS/WS env changed:
docker compose -f docker-compose.prod.yml up -d --force-recreate \
  ws-gateway-1   # name may differ in your compose
```

5. Deploy / reload Meet SPA (`taskio-meet`) to `meet.taskio.digital`  
6. Ensure LiveKit is up: `docker compose … up -d livekit`

### NATS subscriber check

After restart, `meeting-svc` **must** be running. If gateway logs:

```text
no subscribers listening to that message ("meeting.create_public_instant")
```

then `meeting-svc` is down, on an old image, or not connected to the same NATS. Fix meeting-svc first — gateway alone is not enough.

---

## 5) Smoke tests

### 5.1 Public create (no auth)

```bash
curl -sS -X POST "$GATEWAY/v1/public/meetings/instant" \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"DevOps Smoke"}' | jq .
```

Expect `success: true` and fields:

- `meetingId`, `meetingCode`, `joinToken`, `joinUrl`
- `livekitToken`, `livekitWsUrl`
- **`hostSecret`** (once — clients store it)

### 5.2 Guest preview + join (may return waiting)

```bash
JOIN_TOKEN=...   # from create
curl -sS "$GATEWAY/v1/public/meetings/$JOIN_TOKEN" | jq .
curl -sS -X POST "$GATEWAY/v1/public/meetings/$JOIN_TOKEN/join" \
  -H 'Content-Type: application/json' \
  -d '{"displayName":"Guest"}' | jq .
```

If waiting room is on (default for instant):

```json
{ "status": "waiting", "waitingTicketId": "...", "ticketSecret": "...", "meetingId": "..." }
```

Poll until admitted (keep `ticketSecret` from the join response):

```bash
curl -sS "$GATEWAY/v1/public/meetings/$JOIN_TOKEN/waiting/$TICKET_ID?ticketSecret=$TICKET_SECRET" | jq .
```

### 5.3 Host admit (hostSecret)

```bash
MEETING_ID=...
HOST_SECRET=...
TICKET_ID=...

curl -sS -X POST "$GATEWAY/v1/public/meetings/host/$MEETING_ID/waiting" \
  -H 'Content-Type: application/json' \
  -d "{\"hostSecret\":\"$HOST_SECRET\"}" | jq .

curl -sS -X POST "$GATEWAY/v1/public/meetings/host/$MEETING_ID/waiting/$TICKET_ID/admit" \
  -H 'Content-Type: application/json' \
  -d "{\"hostSecret\":\"$HOST_SECRET\"}" | jq .
```

### 5.4 Portal path still works

Authenticated `POST /v1/meetings/instant` with org JWT must still succeed (regression).

### 5.5 Browser

1. Open `https://meet.taskio.digital` → **New meeting**  
2. Second browser / incognito → join via code/link → waiting  
3. Host **Waiting** panel → Admit → guest enters LiveKit  

---

## 6) DNS / TLS / reverse proxy (Meet SPA)

| Item | Value |
|------|--------|
| Host | `meet.taskio.digital` (or your Meet hostname) |
| SPA | Static build of `taskio-meet` (Vite) |
| API | Same gateway as portal (`/v1/...`) — no separate meeting API host required |
| CORS | Meet origin must be allowed (§3) |

Example Nginx SPA + API (pattern only):

```nginx
server {
  server_name meet.taskio.digital;
  # TLS termination...

  root /var/www/taskio-meet;
  index index.html;
  location / {
    try_files $uri /index.html;
  }
}

# API remains on api.* / gateway — Meet SPA calls VITE_API_BASE_URL
```

---

## 7) Security notes for ops

| Topic | Guidance |
|-------|----------|
| `hostSecret` | Returned **once** on create; treat like a session key. HTTPS only. |
| Rate limits | Public create/join are throttled on gateway; keep WAF/rate limits on `/v1/public/meetings/*` |
| Personal org | Synthetic org UUID is fixed; not a real tenant billing seat |
| Portal | Org admin Meet policy still applies to **org** meetings; personal Meet uses open defaults |

---

## 8) Rollback plan

1. Point `PUBLIC_APP_URL` / DNS back to portal join paths if needed  
2. Remove Meet origin from `CORS_ORIGINS` only after SPA is offline  
3. Revert migration **only** if no personal meetings must be kept (§2.4)  
4. Redeploy previous `meeting-svc` / `gateway` images  

Portal JWT meeting APIs do not depend on personal Meet create; rolling back Meet SPA alone is usually enough for product rollback.

---

## 9) Checklist (copy/paste)

- [ ] Backend image includes `PublicMeetHost` migration + public create handlers  
- [ ] `pnpm migration:run:meeting-svc` (or compose `migrations`) succeeded  
- [ ] DB columns / `personal_meet_orgs` verified  
- [ ] `PUBLIC_APP_URL=https://meet.taskio.digital`  
- [ ] `CORS_ORIGINS` / `WS_CORS_ORIGINS` include Meet origin  
- [ ] `meeting-svc` + `gateway` recreated  
- [ ] LiveKit up; browser `LIVEKIT_WS_URL` reachable  
- [ ] `POST /v1/public/meetings/instant` returns `hostSecret`  
- [ ] Guest waiting + host admit smoke test  
- [ ] Portal `POST /v1/meetings/instant` still works  
- [ ] Meet SPA deployed with correct `VITE_*`  

---

## 10) Common failures

| Symptom | Likely cause |
|---------|----------------|
| `no subscribers … meeting.create_public_instant` | `meeting-svc` not running / old build / wrong NATS |
| CORS error in Meet SPA | Meet origin missing from `CORS_ORIGINS` |
| Join link opens portal, not Meet | `PUBLIC_APP_URL` still portal URL |
| Create OK, media fails | LiveKit down or `LIVEKIT_WS_URL` wrong for browsers |
| Guest stuck “Waiting…”, host sees nothing | Old Meet SPA without Waiting admit UI — redeploy FE |
| Webhook sha256 warnings | LiveKit API key/secret mismatch; fix env, recreate livekit + meeting-svc |
