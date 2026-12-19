# Meeting + Collab — Production Docker Compose / Kubernetes checklist

Send this to DevOps. Covers `meeting-svc`, `collab-svc`, LiveKit, `livekit-egress`, Redis session state, MinIO recordings/attachments, migrations, env vars, Nginx, and K8s values.

Related:

- [ubuntu-production.md](./ubuntu-production.md)
- [docker-compose-operations.md](./docker-compose-operations.md)
- **Taskio Meet (public create / migration):** [taskio-meet-devops-setup.md](./taskio-meet-devops-setup.md)
- API: [36-meeting-collab-features.md](../api/36-meeting-collab-features.md)
- FE: [meeting-room-collab-ui.md](../frontend/apps/meeting-svc/meeting-room-collab-ui.md)

---

## 0) Hard rules

| Rule | Why |
|------|-----|
| `NODE_ENV=production` | Disables TypeORM `synchronize` |
| **Never** `DATABASE_SYNC=true` | Use migrations only |
| Same `COLLAB_TOKEN_SECRET` on `meeting-svc` **and** `collab-svc` | Token mint vs verify |
| `LIVEKIT_EGRESS_WS_URL` = **internal** (`ws://livekit:7880`) | Egress talks to SFU inside Docker/K8s |
| `LIVEKIT_WS_URL` = **public** (`wss://rtc…`) | Browsers |
| Do **not** override egress entrypoint | PulseAudio must start or recording aborts |
| Egress needs `cap_add: [SYS_ADMIN]` | Headless Chrome / room-composite |
| Migrations wait for `postgres-meeting` **and** `postgres-collab` | Collab schema |

---

## 1) Compose services that must be up

From `docker-compose.prod.yml`:

| Service | Role |
|---------|------|
| `postgres-meeting` | Meeting DB |
| `postgres-collab` | Whiteboard / live-doc persistence |
| `redis` | Cache / JWT / Socket.IO (`allkeys-lru`) |
| `redis-rtc` | LiveKit room state + meeting session keys (`noeviction`) |
| `nats` | RPC between gateway / meeting / collab |
| `minio` | Recordings + attachments |
| `livekit` | A/V SFU |
| `livekit-egress` | Cloud recording (Enterprise) |
| `meeting-svc` | Meetings API + LiveKit webhook `:3014` |
| `collab-svc` | Socket.IO `/collab` `:3025` |
| `gateway` | Public HTTP `/v1/meetings…` |
| `comm-svc` | Also receives LiveKit webhooks |
| `migrations` (profile `ops`) | One-shot migrate job |

Images DevOps must be able to pull:

```text
livekit/livekit-server:v1.10.1   (or LIVEKIT_IMAGE)
livekit/egress:v1.8.4            (or LIVEKIT_EGRESS_IMAGE)
postgres:16-alpine
redis:7-alpine
nats:2.10-alpine
minio/minio:<pinned RELEASE tag>
<your registry>/rwptms-backend:<tag>
```

---

## 2) `.env.production` — complete variable checklist

Copy into `.env.production`. Mark **required** vs optional.

### 2.1 Core (required)

```env
NODE_ENV=production
NATS_URL=nats://nats:4222
REDIS_URL=redis://redis:6379
MEETING_REDIS_URL=redis://redis-rtc:6379
POSTGRES_USER=rwptms
POSTGRES_PASSWORD=<strong-secret>
```

### 2.2 Meeting + Collab DBs / ports (required)

```env
MEETING_DB_URL=postgresql://rwptms:<password>@postgres-meeting:5432/rwptms_meeting
COLLAB_DB_URL=postgresql://rwptms:<password>@postgres-collab:5432/rwptms_collab
MEETING_HTTP_PORT=3014
COLLAB_HTTP_PORT=3025
```

### 2.3 Collab token + public WS (required)

```env
# Same secret on meeting-svc (mint) and collab-svc (verify)
COLLAB_TOKEN_SECRET=<openssl rand -hex 32>

# Public URL the BROWSER uses (Nginx → 127.0.0.1:3025, path /collab)
# Examples:
#   https://api.example.com/collab
#   https://collab.example.com/collab
COLLAB_WS_URL=https://api.example.com/collab
```

### 2.4 LiveKit public + keys (required for A/V)

```env
LIVEKIT_API_KEY=rwptms_livekit
LIVEKIT_API_SECRET=<openssl rand -hex 32>
LIVEKIT_WS_URL=wss://rtc.example.com
LIVEKIT_HTTP_URL=https://rtc.example.com
LIVEKIT_USE_EXTERNAL_IP=true
# Prefer auto-detect; only set if ICE fails behind multi-NIC / bad autodetection
# LIVEKIT_NODE_IP=
LIVEKIT_RTC_PORT_RANGE_START=50000
LIVEKIT_RTC_PORT_RANGE_END=60000
LIVEKIT_REDIS_ADDRESS=redis-rtc:6379
LIVEKIT_IMAGE=livekit/livekit-server:v1.10.1
```

TURN (hard NAT / UDP blocked). Leave `LIVEKIT_TURN_ENABLED` unset to auto-enable when cert files exist **and** `LIVEKIT_TURN_DOMAIN` is set. Set `true`/`false` to override.

```env
# LIVEKIT_TURN_ENABLED=true
LIVEKIT_TURN_DOMAIN=turn.example.com
LIVEKIT_TURN_TLS_PORT=5349
LIVEKIT_TURN_UDP_PORT=3478
LIVEKIT_TURN_CERT_DIR=./secrets/turn
```

### 2.5 Cloud recording / egress (required if `collab.meetings.recording`)

```env
LIVEKIT_EGRESS_IMAGE=livekit/egress:v1.8.4
# INTERNAL only — Docker/K8s service DNS
LIVEKIT_EGRESS_WS_URL=ws://livekit:7880

MEETING_RECORDINGS_BUCKET=rwptms-meeting-recordings
# Endpoint egress + meeting-svc use to write objects (internal MinIO)
MEETING_RECORDING_EGRESS_S3_ENDPOINT=http://minio:9000
MEETING_RECORDING_LAYOUT=speaker
MEETING_RECORDING_DOWNLOAD_TTL_SEC=300
```

### 2.6 Object storage (required for recording + attachments)

```env
MINIO_ENDPOINT=minio
MINIO_PORT=9000
MINIO_ACCESS_KEY=rwptms
MINIO_SECRET_KEY=<strong-secret>
MINIO_ROOT_USER=rwptms
MINIO_ROOT_PASSWORD=<same-or-stronger>
S3_ENDPOINT=minio
S3_REGION=us-east-1
S3_USE_SSL=false
S3_FORCE_PATH_STYLE=true
# Optional public CDN URL for signed downloads
# S3_PUBLIC_URL=https://minio.example.com

MEETING_ATTACHMENTS_BUCKET=rwptms-meetings
MEETING_ATTACHMENT_SKIP_SCAN=true
```

### 2.7 Public app URLs (required for invite links / CORS)

```env
PUBLIC_APP_URL=https://portal.example.com
GATEWAY_URL=https://api.example.com
CORS_ORIGINS=https://portal.example.com,https://app.example.com
```

### 2.8 Do **not** set

```env
# DATABASE_SYNC=true
# LIVEKIT_NODE_IP=127.0.0.1
# LIVEKIT_EGRESS_WS_URL=ws://127.0.0.1:7880
# COLLAB_WS_URL=ws://localhost:3025/collab   # browsers cannot use localhost of the server
```

---

## 3) Docker Compose — exact commands

```bash
cd /path/to/rwptms-backend/rwptms
git pull

# 1) Env
cp .env.production.example .env.production   # or edit existing
# fill section 2 checklist

# 2) Build backend image
docker compose --env-file .env.production -f docker-compose.prod.yml build

# 3) Infra first
docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
  postgres-meeting postgres-collab redis redis-rtc nats minio livekit livekit-egress

# 4) Migrations (includes meeting-svc + collab-svc)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  build migrations
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations

# Or only meeting + collab:
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e MIGRATION_SERVICES=meeting-svc,collab-svc migrations

# 5) Apps
docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
  meeting-svc collab-svc gateway comm-svc

# 6) Verify
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=80 \
  meeting-svc collab-svc livekit livekit-egress
```

Create MinIO buckets (once):

```bash
# Use mc from a one-shot container if host has no mc
docker run --rm --network rwptms_prod_network minio/mc \
  alias set local http://minio:9000 "$MINIO_ACCESS_KEY" "$MINIO_SECRET_KEY"
docker run --rm --network rwptms_prod_network minio/mc \
  mb -p local/rwptms-meeting-recordings || true
docker run --rm --network rwptms_prod_network minio/mc \
  mb -p local/rwptms-meetings || true
```

---

## 4) Nginx / reverse proxy checklist

| Public host | Upstream | Notes |
|-------------|----------|-------|
| `api…` → `/v1/` | `127.0.0.1:3000` | Gateway |
| Collab WS | `127.0.0.1:3025` | **Must** support WebSocket upgrade; path `/collab` |
| LiveKit | `127.0.0.1:7880` | `wss://rtc…` |
| LiveKit UDP/TCP | host ports `50000-60000/udp`, `7881/tcp` | Firewall open |
| TURN (when enabled) | `5349/tcp`, `3478/udp` | Firewall open |

Example collab location (adjust hostnames):

```nginx
# Option A: same API host under /collab
location /collab {
  proxy_pass http://127.0.0.1:3025;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_read_timeout 3600s;
}
```

Then:

```env
COLLAB_WS_URL=https://api.example.com/collab
```

LiveKit webhook URLs are wired inside Compose to:

- `http://comm-svc:3012/livekit/webhook`
- `http://meeting-svc:3014/livekit/webhook`

No public exposure needed for webhooks if LiveKit is on the same Docker network.

### 4.1 Firewall, TURN, Redis, and host networking

Open these on the host **and** the cloud security group:

| Port | Why |
|------|-----|
| UDP `50000–60000` | WebRTC RTP (`LIVEKIT_RTC_PORT_RANGE_*`) |
| TCP `7881` | ICE/TCP fallback |
| TCP `5349` | TURN/TLS (when TURN is enabled) |
| UDP `3478` | TURN/UDP (when TURN is enabled) |

Also keep TCP `7880` reachable through Nginx (`wss://rtc…`) and UDP `7882` if you publish the optional mux port.

**TURN defaults.** Production Compose leaves `LIVEKIT_TURN_ENABLED` configurable. If it is unset, LiveKit enables TURN only when `fullchain.pem` + `privkey.pem` exist in the mounted cert dir **and** `LIVEKIT_TURN_DOMAIN` is set. Otherwise TURN stays off so the container still starts. Force with `LIVEKIT_TURN_ENABLED=true|false`.

**Redis.** The shared `redis` service keeps `allkeys-lru` because JWT caches, rate limits, and the Socket.IO adapter are cache workloads. LiveKit, egress, and `meeting-svc` use `redis-rtc` with `maxmemory-policy noeviction` so room and session keys are not dropped. Do not point those three at `redis`.

**Host networking (opt-in only).** Default LiveKit stays on `rwptms_network` so `livekit`, `meeting-svc`, `comm-svc`, and `redis-rtc` resolve by container name (`ws://livekit:7880`, webhook URLs, Redis DNS). Do **not** set `network_mode: host` on the default service.

Use host networking only as a deliberate override after you rewrite discovery to loopback/published ports:

- LiveKit Redis → host-reachable `redis-rtc` (publish it or use host gateway IP)
- Egress `ws_url` → `ws://127.0.0.1:7880`
- Webhooks → published `meeting-svc` / `comm-svc` ports, not `http://meeting-svc:3014`

Until that rewrite is in place, keep the bridge network. Wider UDP publishing (`50000–60000`) plus TURN is the supported production path.

---

## 5) Kubernetes values checklist

Use the **same image**, different `command` per Deployment (same pattern as Compose).

### 5.1 Workloads

| Deployment / StatefulSet | command / image | Ports | Depends on |
|--------------------------|-----------------|-------|------------|
| `meeting-svc` | `node dist/apps/meeting-svc/src/main` | 3014 | Postgres meeting, NATS, Redis |
| `collab-svc` | `node dist/apps/collab-svc/src/main` | 3025 | Postgres collab, NATS |
| `livekit` | livekit-server + generated config | 7880, 7881, UDP range | Redis |
| `livekit-egress` | official `livekit/egress` image | — | LiveKit, Redis, S3 |
| `Job/migrations` | `pnpm migrate:all` or `MIGRATION_SERVICES=…` | — | Both Postgres |

### 5.2 ConfigMap / Secret keys (must exist)

**Secret**

- `POSTGRES_PASSWORD`
- `MEETING_DB_URL`, `COLLAB_DB_URL`
- `NATS_URL` (if auth)
- `COLLAB_TOKEN_SECRET`
- `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`
- `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY` (or AWS keys)
- JWT PEMs (or CSI secret mount)

**ConfigMap**

- `NODE_ENV=production`
- `REDIS_URL`
- `MEETING_HTTP_PORT=3014`
- `COLLAB_HTTP_PORT=3025`
- `COLLAB_WS_URL` (public)
- `LIVEKIT_WS_URL`, `LIVEKIT_HTTP_URL` (public)
- `LIVEKIT_EGRESS_WS_URL` (in-cluster DNS, e.g. `ws://livekit:7880`)
- `MEETING_RECORDINGS_BUCKET`
- `MEETING_RECORDING_EGRESS_S3_ENDPOINT`
- `MEETING_ATTACHMENTS_BUCKET`
- `MEETING_RECORDING_LAYOUT`, `MEETING_RECORDING_DOWNLOAD_TTL_SEC`
- `PUBLIC_APP_URL`, `GATEWAY_URL`, `CORS_ORIGINS`

### 5.3 Service / Ingress

| Service | Type | Notes |
|---------|------|-------|
| `meeting-svc` | ClusterIP 3014 | Webhooks from LiveKit only |
| `collab-svc` | ClusterIP 3025 | Ingress with WebSocket |
| `livekit` | LoadBalancer / NodePort | UDP + TCP + WSS |
| `livekit-egress` | ClusterIP (none public) | Needs `securityContext.privileged` or `SYS_ADMIN` |

Egress security (required):

```yaml
securityContext:
  capabilities:
    add: ["SYS_ADMIN"]
# Do not replace container entrypoint
```

### 5.4 Example values fragment (Helm-style)

```yaml
meetingSvc:
  enabled: true
  replicaCount: 2
  command: ["node", "dist/apps/meeting-svc/src/main"]
  ports:
    http: 3014
  envFrom:
    - secretRef: { name: rwptms-meeting }
    - configMapRef: { name: rwptms-meeting }

collabSvc:
  enabled: true
  replicaCount: 2
  command: ["node", "dist/apps/collab-svc/src/main"]
  ports:
    http: 3025
  stickySessions: true   # Socket.IO — prefer Redis adapter if multi-replica
  ingress:
    enabled: true
    path: /collab
    annotations:
      nginx.ingress.kubernetes.io/proxy-read-timeout: "3600"
      nginx.ingress.kubernetes.io/websocket-services: "collab-svc"

livekit:
  enabled: true
  image: livekit/livekit-server:v1.10.1
  redisAddress: redis-rtc:6379
  webhookUrls:
    - http://comm-svc:3012/livekit/webhook
    - http://meeting-svc:3014/livekit/webhook

livekitEgress:
  enabled: true
  image: livekit/egress:v1.8.4
  wsUrl: ws://livekit:7880
  securityContext:
    capabilities: { add: ["SYS_ADMIN"] }

migrations:
  job:
    enabled: true
    env:
      MIGRATION_SERVICES: "meeting-svc,collab-svc"   # or leave empty for all
```

### 5.5 Multi-replica note (`collab-svc`)

Socket.IO rooms are in-memory per process. For `replicas > 1` either:

1. Keep `replicas: 1` for collab (simplest), or  
2. Add a Redis Socket.IO adapter (not in current default) + sticky ingress.

Until Redis adapter is added, **production default: `collab-svc` replicas = 1**.

---

## 6) Entitlements (after migrate)

Confirm billing/platform seed includes:

| Feature key | Typical plan |
|-------------|--------------|
| `collab.meetings` | Business+ |
| `collab.meetings.chat` | Business+ |
| `collab.meetings.recording.local` | Business+ |
| `collab.meetings.recording` | Enterprise |
| `collab.meetings.attachments` | Enterprise |
| `collab.meetings.whiteboard` | Enterprise |
| `collab.meetings.livedoc` | Enterprise |
| `collab.meetings.reactions` | Business+ |

---

## 7) Smoke tests (must pass)

```bash
# Containers
docker compose -f docker-compose.prod.yml ps | egrep 'meeting-svc|collab-svc|livekit|egress'

# HTTP loopback
curl -sf http://127.0.0.1:3014/ || true
curl -sf http://127.0.0.1:3025/ || true
curl -sf http://127.0.0.1:7880/ || true

# API (with auth token)
# POST /v1/meetings/:id/whiteboard
# GET  /v1/meetings/:id/whiteboard/permissions
# POST /v1/meetings/:id/live-doc/token

# Socket.IO: whiteboard:join → canWrite/role/editorId
# Viewer whiteboard:update → WHITEBOARD_READ_ONLY
# Host grant → whiteboard:permission_changed

# Recording (Enterprise): start → EGRESS_ACTIVE → completed → download URL
```

---

## 8) Rollback

1. Roll back `meeting-svc`, `collab-svc`, `gateway` image tags.  
2. Leave DBs forward (migrations usually additive).  
3. Temporarily disable org features: `whiteboard`, `livedoc`, `recording`.  
4. Keep LiveKit + Redis up if A/V-only meetings must continue.

---

## 9) One-page “nothing missing” checklist

- [ ] `.env.production` has every **required** key in §2  
- [ ] `DATABASE_SYNC` unset / false  
- [ ] `postgres-meeting` + `postgres-collab` healthy  
- [ ] Migrations run with image rebuilt after `git pull`  
- [ ] `meeting-svc` + `collab-svc` + `gateway` up  
- [ ] `livekit` + `livekit-egress` up (egress with `SYS_ADMIN`, official entrypoint)  
- [ ] MinIO buckets `rwptms-meeting-recordings` + `rwptms-meetings`  
- [ ] Nginx WebSocket for `/collab` → `:3025`  
- [ ] Public `COLLAB_WS_URL` / `LIVEKIT_WS_URL` use `https`/`wss`  
- [ ] Internal `LIVEKIT_EGRESS_WS_URL=ws://livekit:7880`  
- [ ] Same `COLLAB_TOKEN_SECRET` on both services  
- [ ] Feature keys seeded for plans  
- [ ] Smoke tests §7 green  
- [ ] Firewall: UDP `50000–60000`, TCP `7881`; TURN `5349/tcp` + `3478/udp` when TURN is on  
- [ ] `redis-rtc` healthy (`noeviction`); meeting-svc `MEETING_REDIS_URL` / LiveKit Redis point at it  
- [ ] TURN certs in `./secrets/turn` if using auto-enable; otherwise set `LIVEKIT_TURN_ENABLED` explicitly  
- [ ] LiveKit stays on `rwptms_network` unless you deliberately opt into host networking (see below)  

---

## 10) Message template for DevOps

```text
Please deploy meeting collaboration (meeting-svc + collab-svc + LiveKit egress).

Compose file: docker-compose.prod.yml
Env file: .env.production (fill checklist in docs/deployment/meeting-collab-production-checklist.md)

Commands:
  docker compose --env-file .env.production -f docker-compose.prod.yml build
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
    postgres-meeting postgres-collab redis redis-rtc nats minio livekit livekit-egress
  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
    run --rm migrations
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
    meeting-svc collab-svc gateway

Nginx: proxy WebSocket /collab → 127.0.0.1:3025
Do NOT set DATABASE_SYNC=true
Egress must keep official entrypoint + SYS_ADMIN
K8s: collab-svc replicas=1 until Redis Socket.IO adapter is enabled
```
