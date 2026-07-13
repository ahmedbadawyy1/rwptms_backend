# How to run RWPTMS / Taskio (all services)

> **Architecture overview:** see [`rwptms/docs/BACKEND_ARCHITECTURE.md`](rwptms/docs/BACKEND_ARCHITECTURE.md) for system design, all microservices (incl. **collab-svc**), SaaS planes, and infrastructure.

All commands run from the **`rwptms`** folder (where `docker-compose.yml`, `docker-compose.prod.yml`, and `package.json` live).

---

## Quick reference — all microservices

| # | Service | Docker (`prod` compose) | Local terminal (hybrid dev) |
|---|---------|-------------------------|-----------------------------|
| 1 | Gateway | `gateway` | `pnpm run start:dev` |
| 2 | Auth | `auth-svc` | `pnpm exec nest start auth-svc --watch` |
| 3 | User | `user-svc` | `pnpm exec nest start user-svc --watch` |
| 4 | Project | `project-svc` | `pnpm exec nest start project-svc --watch` |
| 5 | Task | `task-svc` | `pnpm exec nest start task-svc --watch` |
| 6 | Time | `time-svc` | `pnpm exec nest start time-svc --watch` |
| 7 | Admin | `admin-svc` | `pnpm exec nest start admin-svc --watch` |
| 8 | Agent | `agent-svc` | `pnpm exec nest start agent-svc --watch` |
| 9 | Notif | `notif-svc` | `pnpm exec nest start notif-svc --watch` |
| 10 | Report | `report-svc` | `pnpm exec nest start report-svc --watch` |
| 11 | Screenshot | `screenshot-svc` | `pnpm exec nest start screenshot-svc --watch` |
| 12 | WS Gateway | `ws-gateway-1`, `ws-gateway-2` | `pnpm exec nest start ws-gateway --watch` |
| 13 | Comm | `comm-svc` | `pnpm run start:dev:comm-svc` |
| 14 | Notion | `notion-svc` | `pnpm run start:dev:notion-svc` |
| 15 | Meeting | `meeting-svc` | `pnpm run start:dev:meeting-svc` |
| 16 | **Collab** | `collab-svc` | `pnpm run start:dev:collab-svc` |
| 17 | **Billing** | `billing-svc` | `pnpm run start:dev:billing-svc` |
| 18 | **Platform** | `platform-svc` | `pnpm run start:dev:platform-svc` |
| 19 | **Support** | `support-svc` | `pnpm run start:dev:support-svc` |
| 20 | **Compliance** | `compliance-svc` | `pnpm run start:dev:compliance-svc` |

```bash
docker compose up -d postgres-compliance nats redis
```
**Taskio admin portal** (React) is not in Docker yet — run separately:

```bash
cd admin-portal && pnpm install && pnpm dev
```

→ http://localhost:5174 (Taskio operator UI: plans, tenants, coupons, support queue)

### Minimum stacks (hybrid)

| Goal | Infra (`docker compose up -d`) | App terminals |
|------|--------------------------------|---------------|
| Login / workspace | `postgres-auth`, `postgres-users`, `nats`, `redis` | gateway + auth-svc + user-svc |
| SaaS billing | + `postgres-billing` | + billing-svc (+ `stripe listen`) |
| Tenant provision | + `postgres-platform` | + platform-svc |
| Support tickets | + `postgres-support` | + support-svc |
| Full SaaS admin | all above | billing + platform + support + admin-portal |

```bash
# Typical SaaS dev — one-liner infra
docker compose up -d postgres-auth postgres-users postgres-billing postgres-platform postgres-support nats redis

# Then in separate terminals:
pnpm run start:dev                    # gateway :3000
pnpm exec nest start auth-svc --watch
pnpm exec nest start user-svc --watch
pnpm run start:dev:billing-svc        # :3020 (Stripe webhooks)
pnpm run start:dev:platform-svc
pnpm run start:dev:support-svc
```

---

## Option A — Run everything in Docker (recommended)

Uses `docker-compose.prod.yml`: all Postgres DBs, NATS, Redis, MinIO, LiveKit, gateway, and every microservice in containers.

### A.1 First-time setup

```bash
cd rwptms

# 1) Env for Docker (hostnames like postgres-auth:5432 — NOT localhost)
cp .env.production.example .env.docker
# The file must include: RWPTMS_ENV_FILE=.env.docker
# (tells compose to load .env.docker for containers, not .env.production)
```

Edit `.env.docker` — minimum changes for local Docker:

```env
POSTGRES_PASSWORD=rwptms_secret
GATEWAY_BIND_ADDR=0.0.0.0
WS_BIND_ADDR=0.0.0.0
PUBLIC_APP_URL=http://localhost:5173
CORS_ORIGINS=http://localhost:5173,http://localhost:3000

# All DB URLs use docker service names, e.g.:
AUTH_DB_URL=postgresql://rwptms:rwptms_secret@postgres-auth:5432/rwptms_auth
BILLING_DB_URL=postgresql://rwptms:rwptms_secret@postgres-billing:5432/rwptms_billing
# ... (copy pattern from .env.production.example for every service)

# SaaS / Stripe (test keys)
DEPLOYMENT_MODE=cloud_saas
STRIPE_SECRET_KEY=sk_test_...
STRIPE_PUBLISHABLE_KEY=pk_test_...
STRIPE_WEBHOOK_SECRET=whsec_...
```

```bash
# 2) JWT keys (required)
mkdir -p secrets
# place jwt-access-private.pem and jwt-access-public.pem in secrets/

# 3) Build image once (all services share rwptms-backend:local — do NOT use parallel build)
docker compose --env-file .env.docker -f docker-compose.prod.yml build --parallel 1

# 4) Start full stack
docker compose --env-file .env.docker -f docker-compose.prod.yml up -d

# 5) Run migrations (all services incl. billing-svc, meeting-svc, collab-svc, notion-svc)
docker compose --profile ops --env-file .env.docker -f docker-compose.prod.yml run --rm migrations
```

### A.2 Verify

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml ps
curl -I http://127.0.0.1:3000/api/docs
curl http://127.0.0.1:3000/v1/billing/plans
```

| URL | Service |
|-----|---------|
| http://localhost:3000 | API gateway + Swagger |
| http://localhost:3011 | WebSocket (ws-gateway-1) |
| http://localhost:3013 | WebSocket (ws-gateway-2) |
| http://localhost:3014 | Meeting LiveKit webhook (`meeting-svc`) |
| http://localhost:3020/webhooks/stripe | Billing Stripe webhooks |
| http://localhost:3025/collab | Collab WS (`collab-svc` whiteboard / live-doc) |
| http://localhost:9001 | MinIO console |
| http://localhost:7880 | LiveKit |

### A.3 Stripe (test mode) with Docker billing

1. Put test keys in `.env.docker`.
2. Forward webhooks while testing:

```bash
stripe listen --forward-to localhost:3020/webhooks/stripe
```

Copy the printed `whsec_...` into `.env.docker`, then recreate billing-svc:

```bash
docker compose --env-file .env.docker -f docker-compose.prod.yml up -d --force-recreate billing-svc
```

3. Publish plans (super-admin JWT):

```bash
curl -X POST http://localhost:3000/v1/super-admin/plans/{planId}/publish \
  -H "Authorization: Bearer $JWT"
```

### A.4 Day-to-day Docker commands

```bash
# Start / rebuild after git pull (build first, then up — avoids "image already exists" race)
docker compose --env-file .env.docker -f docker-compose.prod.yml build --parallel 1
docker compose --env-file .env.docker -f docker-compose.prod.yml up -d

# Logs
docker compose --env-file .env.docker -f docker-compose.prod.yml logs -f --tail=200 gateway billing-svc

# Stop (keeps data volumes)
docker compose --env-file .env.docker -f docker-compose.prod.yml down

# Re-run migrations only
docker compose --profile ops --env-file .env.docker -f docker-compose.prod.yml run --rm migrations
```

---

## Option B — Hybrid local dev (infra in Docker, apps on host)

Run databases and infra in Docker; run NestJS services on the host with hot reload.

### B.1 Start all infrastructure

```bash
cd rwptms
docker compose up -d
```

Starts **all** local Postgres instances (ports 5433–5445, **5455 billing**, **5456 platform**, **5457 support**), NATS, Redis, MinIO, LiveKit, MailHog.

### B.2 Configure `.env` for localhost DB URLs

Copy `.env.example` → `.env`. DB URLs must use `localhost` and mapped ports. Include Stripe test keys and:

```env
BILLING_DB_URL=postgresql://rwptms:rwptms_secret@localhost:5455/rwptms_billing
PLATFORM_DB_URL=postgresql://rwptms:rwptms_secret@localhost:5456/rwptms_platform
SUPPORT_DB_URL=postgresql://rwptms:rwptms_secret@localhost:5457/rwptms_support
DEPLOYMENT_MODE=cloud_saas
BILLING_HTTP_PORT=3020
```

### B.3 Install, build, migrate (first time)

```bash
pnpm install
pnpm run build
pnpm migration:run:billing-svc
pnpm migration:run:platform-svc
pnpm migration:run:support-svc
# Or all at once:
pnpm migrate:all
```

### B.4 Start app services

**All services in one command** (after `pnpm run build`):

```bash
pnpm run start:all
```

This starts gateway + every Nest app in watch mode, including **`meeting-svc`** and the new **`collab-svc`** (whiteboard / live-doc WS on `:3025`).

**Minimum for login:** gateway + auth-svc + user-svc.

**For billing / SaaS** also run:

```bash
pnpm run start:dev:billing-svc    # port 3020
pnpm run start:dev:platform-svc   # tenant provision, /v1/platform/*
pnpm run start:dev:support-svc      # vendor support tickets
stripe listen --forward-to localhost:3020/webhooks/stripe
```

**For Taskio admin portal** (plans, tenants, coupons, support queue):

```bash
cd admin-portal && pnpm dev   # http://localhost:5174
```

API ready at **http://localhost:3000**.

**Troubleshooting:**

- **Register/Login "Empty response"** → auth-svc or user-svc not running.
- **billing-svc `ECONNREFUSED` on database** → start billing Postgres: `docker compose up -d postgres-billing` (port 5455). In dev, tables are auto-created (`synchronize`); no migration needed unless `NODE_ENV=production`.
- **`env file .env.production not found`** when using `.env.docker` → add `RWPTMS_ENV_FILE=.env.docker` at the top of `.env.docker`, or run: `RWPTMS_ENV_FILE=.env.docker docker compose --env-file .env.docker ...`
- **`image rwptms-backend:local already exists` during `up --build`** → all services share one image tag; parallel export races. Run `build --parallel 1` first, then `up -d` (without `--build`).
- **Billing checkout fails** → publish plans to Stripe, ensure `billing-svc` is up, `stripe listen` running.
- **EADDRINUSE :3000** → `lsof -i :3000` then kill the old gateway process.
- **Invited user can't login** → `UPDATE auth_users SET status = 'active' WHERE email = '...';` in `rwptms_auth`.

---

## Database ports (`docker-compose.yml` infra)

| Database | Port | DB name |
|----------|------|---------|
| Auth | 5433 | rwptms_auth |
| Users | 5434 | rwptms_users |
| Projects | 5435 | rwptms_projects |
| Tasks | 5436 | rwptms_tasks |
| Time | 5437 | rwptms_time |
| Agent | 5438 | rwptms_agent |
| Screenshots | 5439 | rwptms_screenshots |
| Reports | 5440 | rwptms_reports |
| Notif | 5441 | rwptms_notif |
| Admin | 5442 | rwptms_admin |
| Comm | 5443 | rwptms_comm |
| Notion | 5444 | rwptms_notion |
| Meeting | 5445 | rwptms_meeting |
| **Collab** | **5446** | **rwptms_collab** |
| **Billing** | **5455** | **rwptms_billing** |
| **Platform** | **5456** | **rwptms_platform** |
| **Support** | **5457** | **rwptms_support** |

User: `rwptms` / Password: `rwptms_secret`

### Inspect data (psql via Docker)

```bash
docker compose exec postgres-auth psql -U rwptms -d rwptms_auth -c "SELECT id, email, status FROM auth_users;"
docker compose exec postgres-users psql -U rwptms -d rwptms_users -c "SELECT id, name, slug, tenant_tier FROM organizations;"
docker compose exec postgres-billing psql -U rwptms -d rwptms_billing -c "SELECT slug, name FROM plans;"
docker compose exec postgres-billing psql -U rwptms -d rwptms_billing -c "SELECT org_id, status, seats_purchased FROM org_subscriptions;"
```

### Stop infra

```bash
docker compose down
```

---

## Feature-specific snippets (hybrid mode)

**Notion:**

```bash
docker compose up -d postgres-notion minio nats
pnpm run start:dev:notion-svc
```

**Comm / voice:**

```bash
docker compose up -d postgres-comm livekit nats
pnpm run start:dev:comm-svc
```

**Meetings** (schedule / join / LiveKit):

```bash
docker compose up -d postgres-meeting nats livekit redis
pnpm migration:run:meeting-svc
pnpm run start:dev:meeting-svc
# HTTP webhook (LiveKit): :3014 — MEETING_HTTP_PORT
```

**Collab** (new — whiteboard + live meeting notes; used with meetings):

```bash
docker compose up -d postgres-collab nats redis
pnpm migration:run:collab-svc
pnpm run start:dev:collab-svc
# WebSocket / HTTP: :3025 — COLLAB_HTTP_PORT
# Env (optional): COLLAB_DB_URL, COLLAB_WS_URL, COLLAB_TOKEN_SECRET
```

Full meetings collaboration stack (meeting + collab together):

```bash
docker compose up -d postgres-meeting postgres-collab nats livekit redis
pnpm migration:run:meeting-svc
pnpm migration:run:collab-svc
pnpm run start:dev:meeting-svc
pnpm run start:dev:collab-svc
# Or start everything (incl. both): pnpm run start:all
```

**Billing / SaaS:**

```bash
docker compose up -d postgres-billing postgres-platform nats redis
pnpm migration:run:billing-svc
pnpm migration:run:platform-svc
pnpm run start:dev:billing-svc
pnpm run start:dev:platform-svc
stripe listen --forward-to localhost:3020/webhooks/stripe
```

**Support tickets:**

```bash
docker compose up -d postgres-support nats
pnpm migration:run:support-svc
pnpm run start:dev:support-svc
```

---

## Production server — deploy / update

```bash
cd /opt/rwptms-backend/rwptms

# 1) pull + rebuild stack
sudo git pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build

# 2) rebuild migrations image (important after schema changes)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml build --no-cache migrations

# 3) run migrations (all services incl. billing-svc, meeting-svc, collab-svc, notion-svc)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations

# — OR first-time / empty DB only: schema sync —
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=notion-svc \
  migrations pnpm schema:sync:all

# 4) verify billing tables exist
docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres-billing \
  psql -U rwptms -d rwptms_billing -c "\dt"

# 5) recreate runtime services after billing/platform changes
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate \
  billing-svc platform-svc gateway user-svc auth-svc

# 6) logs / health
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f --tail=200 billing-svc gateway
curl -I http://127.0.0.1:3000/api/docs
curl http://127.0.0.1:3000/v1/billing/plans
```

**Add to `.env.production` on server (if missing):**

```env
BILLING_DB_URL=postgresql://rwptms:YOUR_PASSWORD@postgres-billing:5432/rwptms_billing
PLATFORM_DB_URL=postgresql://rwptms:YOUR_PASSWORD@postgres-platform:5432/rwptms_platform
SUPPORT_DB_URL=postgresql://rwptms:YOUR_PASSWORD@postgres-support:5432/rwptms_support
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PUBLISHABLE_KEY=pk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
DEPLOYMENT_MODE=cloud_saas
PUBLIC_APP_URL=https://portal.taskio.digital
```

**Stripe webhook on server:** `https://api.taskio.digital/webhooks/stripe` → Nginx proxies to `billing-svc:3020`.

**Full schema sync (all services):**

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,meeting-svc,billing-svc,platform-svc,support-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc \
  migrations pnpm schema:sync:all
```

________

Status (know what's running / healthy)
# containers status (Up / Restarting / Healthy)
docker compose --env-file .env.production -f docker-compose.prod.yml ps
# show all containers (even one-off runs)
docker ps -a
# live resources (cpu/ram)
docker stats
# check one service logs (replace gateway)
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f --tail=200 gateway
# see why something is restarting
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=200 livekit billing-svc
Build (after git pull)
# rebuild all app images used by compose
docker compose --env-file .env.production -f docker-compose.prod.yml build
# rebuild only migrations image (recommended before running migrations)
docker compose --env-file .env.production -f docker-compose.prod.yml build migrations
# if you suspect "old code still running"
docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache migrations
Start / Stop / Restart
# start everything
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
# start + build (most common)
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
# restart a service (replace gateway)
docker compose --env-file .env.production -f docker-compose.prod.yml restart gateway billing-svc
# stop services (keeps volumes/data)
docker compose --env-file .env.production -f docker-compose.prod.yml stop
# stop + remove containers (keeps volumes/data)
docker compose --env-file .env.production -f docker-compose.prod.yml down
Migrations / Schema
# run ops migrations container (migrate:all — includes billing-svc)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
# first-time empty DB only: create tables
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations pnpm schema:sync:all
Cleanup (safe)

# remove stopped one-off containers
docker container prune -f
# remove unused images (free disk)
docker image prune -f




____________
front in sever 
Clean and build:

rm -rf dist
npm ci
npm run build
Prove the bundle has the new API (no IP):

grep -R "20.109.33.156" dist/ || echo "OK: IP not in bundle"
grep -R "api.taskio.digital" dist/ | head -1
Publish that dist to the folder Caddy serves (you used /var/www/rwptms-portal):

sudo rsync -a --delete dist/ /var/www/rwptms-portal/
# or: sudo cp -a dist/. /var/www/rwptms-portal/
Browser: hard refresh or empty cache (Ctrl+Shift+R), or try incognito. Old JS is often cached.

You do not need Nginx for this; Caddy reads files from disk, so updating /var/www/rwptms-portal is enough (no Caddy reload required for static files).

______

Note: This builds a full mesh of 1:1 channels: 
N users ⇒ N(N−1)/2 DM channels. Large orgs mean many rows and more work on each new member; that matches an "all chats pre-created" style product.

Orgs created before this change never received org.registered; they may still have no comm channels until you backfill or run a one-off script.

_______________
# Preview only (no DB writes)
pnpm run backfill:comm-orgs -- --dry-run

# Apply for all orgs
pnpm run backfill:comm-orgs

# Single org
pnpm run backfill:comm-orgs -- --org-id=<ORG_UUID>

# Include team channels (see above)
pnpm run backfill:comm-orgs -- --with-teams





# Re-run project schema sync
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=project-svc \
  migrations pnpm schema:sync:all
Then continue others:


docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,meeting-svc,billing-svc,report-svc,user-svc \
  migrations pnpm schema:sync:all




git pull
docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache gateway
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate gateway  



 docker compose exec postgres-auth psql -U rwptms -d rwptms_auth -c "
 INSERT INTO auth_users ( email, password_hash, status, failed_login_attempts, locked_until)
   VALUES (

    'ahmed.ezzat@strategizeit.us',
    '\$2b\$12\$oLks1Fa3tsWJf5S4..YkY.5aKimKi6rTzwKA7b.8YOX5UL4zuFA3q',
    'active',
     0,
    NULL
  )
   ON CONFLICT (email) DO UPDATE SET
    password_hash = EXCLUDED.password_hash,
     status = 'active',
     failed_login_attempts = 0,
    locked_until = NULL,
   updated_at = NOW();
 "




 sudo git pull

  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=project-svc   migrations pnpm schema:sync:all

  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,meeting-svc,billing-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all

 docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate


 docker compose --env-file .env.production -f docker-compose.prod.yml logs -f gateway ws-gateway report-svc time-svc comm-svc notion-svc billing-svc

 1392  sudo git pull
 1393  sudo nginx -t && sudo systemctl reload nginx

 docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache

 docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=project-svc   migrations pnpm schema:sync:all


 docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,meeting-svc,billing-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all
 
  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate


docker compose --env-file .env.production -f docker-compose.prod.yml ps
 1399  curl -I http://127.0.0.1:3000/api/docs





ption B (richer, needs backend work): Make the dropdown match real types.

Add a reportType -> renderer map in the worker:

productivity → current PDF
attendance → minimal PDF showing only attendance columns + workday compliance KPI
compliance → from compliance-center data
analytics → from analytics/advanced (consistency, burnout, trend)
benchmark → from comparison
explain-score → from explain-score (one user, one day)
Each would need its own builder function (similar to buildTaskioProductivityPdf). Until that's in place, those menu items will produce the same file as Productivity and confuse managers.





 1394  docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache
 1395  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=project-svc   migrations pnpm schema:sync:all
 1396  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,meeting-svc,billing-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all
 1397  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate
 1398  docker compose --env-file .env.production -f docker-compose.prod.yml ps

---

## SaaS Billing Deploy Order (run once, then migrations only on updates)

> Full guide: `rwptms/docs/deployment/ubuntu-production.md` § 11.2
> Alerting runbook: `rwptms/docs/deployment/observability-alerting.md`

### First SaaS deploy (existing self-hosted installation being upgraded)

```bash
# 1. Pull latest code
sudo git pull

# 2. Build images
docker compose --env-file .env.production -f docker-compose.prod.yml build

# 3. User-svc migration (tenant_tier, db_connection_key, custom_domain columns)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm migration:run:user-svc

# 4. Billing-svc migration (9 billing tables)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm migration:run:billing-svc

# 5. Start all services
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate

# 6. Backfill billing for existing orgs (dry-run first)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm backfill:billing-orgs -- --dry-run
# If output looks correct, apply:
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm backfill:billing-orgs -- --plan=free --grandfather-business

# 7. Verify smoke test (set SMOKE_SUPER_ADMIN_TOKEN first)
GATEWAY_URL=https://api.taskio.digital \
  SMOKE_SUPER_ADMIN_TOKEN=<jwt> \
  pnpm smoke:test -- --skip-stripe

# 8. Publish plans to Stripe (one-time)
curl -X POST https://api.taskio.digital/v1/super-admin/plans/{planId}/publish \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT"
```

### Routine update deploy

```bash
sudo git pull
docker compose --env-file .env.production -f docker-compose.prod.yml build
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate
```
 1399  curl -I http://127.0.0.1:3000/api/docs
