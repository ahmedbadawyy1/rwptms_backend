# How to run RWPTMS (all services)

From the **rwptms** folder (same level as `docker-compose.yml` and `package.json`).

## 1. Database and infrastructure

**Option A — Use Docker (recommended, no manual DB setup):**

- You do **not** create databases or tables yourself. Start Postgres (and other services) with Docker; the app creates tables automatically (TypeORM `synchronize` in dev).

```bash
docker compose up -d postgres-auth postgres-users nats redis
```

- This starts Postgres on **port 5433** (DB `rwptms_auth`) and **5434** (DB `rwptms_users`) with user `rwptms` / password `rwptms_secret` (see `.env`). Tables are created when auth-svc and user-svc start.

**Option B — Use your own Postgres (e.g. pgAdmin, user postgres / password 123456789):**

- Create **one database per service** (e.g. `rwptms_auth`, `rwptms_users`). Do **not** put all tables in one database named `rwptms` — auth-svc expects `rwptms_auth`, user-svc expects `rwptms_users`.
- In `.env` set (default port is 5432):

```env
AUTH_DB_URL=postgresql://postgres:123456789@localhost:5432/rwptms_auth
USERS_DB_URL=postgresql://postgres:123456789@localhost:5432/rwptms_users
```

- Leave the databases **empty**; TypeORM will create the tables when you start auth-svc and user-svc.

Optional: start all infra (all Postgres DBs, NATS, Redis, MinIO, MailHog):

```bash
docker compose up -d
```

## 2. Install dependencies and build shared (first time only)

From **rwptms**:

```bash
npm install
npm run build
```

This builds the shared library and the default app so `@rwptms/shared` resolves at runtime. (Optional: use pnpm — `npm install -g pnpm` then `pnpm install`.)

**Single command to run gateway + all microservices (from rwptms, after `npm run build`):**
```bash
npm run start:all
```
This creates `node_modules/@rwptms/shared` → `dist/libs/shared/src` so every service can resolve `@rwptms/shared`. Run from the **rwptms** folder. You must run `npm run build` at least once before `start:all`.

## 3. Start the app (3 terminals)

Open 3 terminal tabs/windows, all from the **rwptms** folder.

**Terminal 1 — Gateway (port 3000):**
```bash
npm run start:dev
```

**Terminal 2 — Auth service (port 3001):**
```bash
npx nest start auth-svc --watch
```

**Terminal 3 — User service (port 3002):**
```bash
npx nest start user-svc --watch
```

When all three show “listening” / “Nest application successfully started”, the API is ready at **http://localhost:3000**.

**If Register/Login returns "Empty response" or "no subscribers":** start **auth-svc** (Terminal 2) and try again.

**Activate account:** New registrations are created with status `active` and can log in immediately. If you have an existing user that was created as `invited` and cannot log in, set them to active in the auth DB, e.g. in `rwptms_auth`: `UPDATE auth_users SET status = 'active' WHERE email = 'your@email.com';`

**If you see "EADDRINUSE: address already in use :::3000":** another process (often a previous gateway) is using port 3000. Stop it or kill it (e.g. `lsof -i :3000` then `kill <PID>`), or close the other terminal that’s running the gateway.

**Always run all commands from the rwptms folder** (where `package.json` and `docker-compose.yml` are). auth-svc and user-svc need this so `@rwptms/shared` resolves correctly.

## 4. Optional — more services

If you need other microservices (projects, tasks, time, etc.), run each in its own terminal from **rwptms**:

```bash
npx nest start project-svc --watch
npx nest start task-svc --watch
npx nest start time-svc --watch
# etc.
```

## 5. Open the database and see data

Make sure Postgres is running (`docker compose up -d postgres-auth postgres-users`). Then use any of these:

**pgAdmin (or other GUI)**

1. Add a new server:
   - **Host:** `localhost`
   - **Port:** `5433` for auth DB, or `5434` for users DB (each container has its own port)
   - **Username:** `rwptms`
   - **Password:** `rwptms_secret`
2. Connect and open the database:
   - On port **5433** → database **`rwptms_auth`** (tables: `auth_users`, `refresh_tokens`, `mfa_secrets`, etc.)
   - On port **5434** → database **`rwptms_users`** (tables: `organizations`, `users`, `teams`, etc.)
3. To see both in pgAdmin, add **two** servers (same user/password, one with port 5433, one with port 5434), or one server on 5433 and one on 5434.

**Command line (psql via Docker)**

From the **rwptms** folder:

```bash
# Auth DB (users, tokens, MFA)
docker compose exec postgres-auth psql -U rwptms -d rwptms_auth -c "SELECT id, email, status FROM auth_users;"

# Users DB (organizations, profiles, teams)
docker compose exec postgres-users psql -U rwptms -d rwptms_users -c "SELECT id, name, slug FROM organizations; SELECT id, email, first_name, last_name FROM users;"
```

To open an interactive psql session:

```bash
docker compose exec postgres-auth psql -U rwptms -d rwptms_auth
```

Then run SQL (e.g. `\dt` to list tables, `SELECT * FROM auth_users;`).

**Connection summary (Docker)**

| Database      | Host     | Port | User   | Password      | Database name   |
|---------------|----------|------|--------|---------------|------------------|
| Auth          | localhost| 5433 | rwptms | rwptms_secret | rwptms_auth     |
| Users         | localhost| 5434 | rwptms | rwptms_secret | rwptms_users    |
| Notion        | localhost| 5444 | rwptms | rwptms_secret | rwptms_notion   |

## 6. Stop infrastructure

```bash
docker compose down
```

---

**Quick copy-paste (one per terminal, using npm):**

- `npm run start:dev`
- `npx nest start auth-svc --watch`
- `npx nest start user-svc --watch`






_________________________
# Local dev — one terminal per service (from rwptms/)

| # | Service | Command |
|---|---------|---------|
| 1 | Gateway | `npm run start:dev` |
| 2 | Auth | `npx nest start auth-svc --watch` |
| 3 | User | `npx nest start user-svc --watch` |
| 4 | Project | `npx nest start project-svc --watch` |
| 5 | Task | `npx nest start task-svc --watch` |
| 6 | Time | `npx nest start time-svc --watch` |
| 7 | Admin | `npx nest start admin-svc --watch` |
| 8 | Agent | `npx nest start agent-svc --watch` |
| 9 | Notif | `npx nest start notif-svc --watch` |
| 10 | Report | `npx nest start report-svc --watch` |
| 11 | Screenshot | `npx nest start screenshot-svc --watch` |
| 12 | WS Gateway | `npx nest start ws-gateway --watch` |
| 13 | Comm | `pnpm run start:dev:comm-svc` |
| 14 | **Notion** | `pnpm run start:dev:notion-svc` |

docker compose up -d postgres-meeting nats livekit mailhog
pnpm migration:run:meeting-svc   # production; dev uses synchronize
pnpm start:dev:meeting-svc
**Notion — infra (local):**

```bash
# Postgres (port 5444) + MinIO for image blocks + NATS
docker compose up -d postgres-notion minio nats

# API: /v1/notion/*  |  Swagger: http://localhost:3000/api/docs (filter "Notion")
pnpm run start:dev:notion-svc   # terminal 14
# Gateway must be running (terminal 1) — notion-svc is NATS-only
```

**Comm — infra (local):**

```bash
docker compose up -d postgres-comm livekit -d
pnpm run start:dev:comm-svc
```

____________________
## Production server — deploy / update (including Notion)

```bash
cd /opt/rwptms-backend/rwptms

# 1) pull + rebuild stack
sudo git pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build

# 2) rebuild migrations image (important after schema changes)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml build --no-cache migrations

# 3) run migrations (all services incl. notion-svc)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations

# — OR first-time / empty notion DB only: schema sync —
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=notion-svc \
  migrations pnpm schema:sync:all

# 4) verify notion tables exist
docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres-notion \
  psql -U rwptms -d rwptms_notion -c "\dt"

# 5) recreate runtime services (gateway + notion + deps)
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate \
  notion-svc gateway notif-svc

# 6) logs / health
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f --tail=200 notion-svc gateway
curl -I http://127.0.0.1:3000/api/docs
```

**Add to `.env.production` on server (if missing):**

```env
NOTION_DB_URL=postgresql://rwptms:YOUR_PASSWORD@postgres-notion:5432/rwptms_notion
```

**Full schema sync (all services, incl. notion):**

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm \
  -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc \
  migrations pnpm schema:sync:all
```

________

Status (know what’s running / healthy)
# containers status (Up / Restarting / Healthy)
docker compose --env-file .env.production -f docker-compose.prod.yml ps
# show all containers (even one-off runs)
docker ps -a
# live resources (cpu/ram)
docker stats
# check one service logs (replace gateway)
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f --tail=200 gateway
# see why something is restarting
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=200 livekit
Build (after git pull)
# rebuild all app images used by compose
docker compose --env-file .env.production -f docker-compose.prod.yml build
# rebuild only migrations image (recommended before running migrations)
docker compose --env-file .env.production -f docker-compose.prod.yml build migrations
# if you suspect “old code still running”
docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache migrations
Start / Stop / Restart
# start everything
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
# start + build (most common)
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
# restart a service (replace gateway)
docker compose --env-file .env.production -f docker-compose.prod.yml restart gateway
# stop services (keeps volumes/data)
docker compose --env-file .env.production -f docker-compose.prod.yml stop
# stop + remove containers (keeps volumes/data)
docker compose --env-file .env.production -f docker-compose.prod.yml down
Migrations / Schema
# run ops migrations container (migrate:all)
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
N
N users ⇒ 
N
(
N
−
1
)
/
2
N(N−1)/2 DM channels. Large orgs mean many rows and more work on each new member; that matches an “all chats pre-created” style product.

Orgs created before this change never received org.registered; they may still have no comm channels until you backfill or run a one-off script. I can outline that migration if you want.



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
  -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,report-svc,user-svc \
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

  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all

 docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate


 docker compose --env-file .env.production -f docker-compose.prod.yml logs -f gateway ws-gateway report-svc time-svc comm-svc notion-svc

 1392  sudo git pull
 1393  sudo nginx -t && sudo systemctl reload nginx

 docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache

 docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=project-svc   migrations pnpm schema:sync:all


 docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all
 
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
 1396  docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm   -e SCHEMA_SYNC_SERVICES=task-svc,time-svc,comm-svc,notion-svc,report-svc,user-svc,auth-svc,notif-svc,agent-svc,admin-svc,screenshot-svc   migrations pnpm schema:sync:all
 1397  docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate
 1398  docker compose --env-file .env.production -f docker-compose.prod.yml ps
 1399  curl -I http://127.0.0.1:3000/api/docs