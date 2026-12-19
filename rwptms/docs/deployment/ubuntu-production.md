# Ubuntu Production Deployment

This guide deploys the RWPTMS backend on a single Ubuntu server with Docker Compose.

## 1. Prepare the server

Install base packages:

```bash
sudo apt update
sudo apt install -y ca-certificates curl gnupg git ufw nginx
```

Install Docker Engine and the Compose plugin:

```bash
sudo install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "$VERSION_CODENAME") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in after adding your user to the `docker` group.

## 2. Open the required firewall ports

HTTP/TLS and LiveKit media need these ports:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 7880/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 7882/udp
sudo ufw allow 50000:60000/udp
# Embedded TURN (when LIVEKIT_TURN_ENABLED=true, or when it is unset and TURN certs exist — see section 9):
sudo ufw allow 3478/udp
sudo ufw allow 5349/tcp
sudo ufw allow 5349/udp
sudo ufw enable
```

The production Compose file keeps the API, Socket.IO gateway, comm webhook, and MinIO webhooks bound to `127.0.0.1` by default, so they are not exposed directly on the public IP.

### Public IP, no domain yet (temporary)

Until you have DNS + Nginx + TLS, you can expose **Gateway**, **WebSocket (ws-gateway)**, and **LiveKit signaling** on `0.0.0.0` so browsers anywhere can reach **`http://YOUR_PUBLIC_IP:port`**. Replace `YOUR_PUBLIC_IP` with your server address.

**1. Firewall on the VM** (in addition to section 2, or instead of only 80/443 while testing):

```bash
sudo ufw allow 3000/tcp
sudo ufw allow 3011/tcp
sudo ufw allow 3013/tcp
sudo ufw allow 7880/tcp
sudo ufw allow 7881/tcp
sudo ufw allow 7882/udp
sudo ufw allow 50000:60000/udp
sudo ufw reload
```

**2. Cloud provider:** In Azure / AWS / etc., add inbound rules for the same ports (NSG / security group). `ufw` alone is not enough if the cloud blocks them.

**3. `.env.production` — bind addresses and public URLs:**

```env
GATEWAY_BIND_ADDR=0.0.0.0
WS_BIND_ADDR=0.0.0.0
LIVEKIT_BIND_ADDR=0.0.0.0

GATEWAY_URL=http://YOUR_PUBLIC_IP:3000
RWPTMS_WS_URL=http://YOUR_PUBLIC_IP:3011
LIVEKIT_WS_URL=ws://YOUR_PUBLIC_IP:7880

PUBLIC_APP_URL=http://YOUR_PUBLIC_IP:5173
RESET_PASSWORD_BASE_URL=http://YOUR_PUBLIC_IP:5173
CORS_ORIGINS=http://YOUR_PUBLIC_IP:5173,http://YOUR_PUBLIC_IP:3000
WS_CORS_ORIGINS=http://YOUR_PUBLIC_IP:5173
```

Use your real frontend origin in `CORS_ORIGINS` (Vite dev on port 5173, or another host/port if the SPA is deployed elsewhere).

**4. Apply:**

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate gateway ws-gateway-1 ws-gateway-2 livekit
```

**5. Frontend (any machine):**

| What | Point to |
|------|----------|
| REST API / Swagger | `http://YOUR_PUBLIC_IP:3000` (same as `GATEWAY_URL`) |
| Socket.IO client | `http://YOUR_PUBLIC_IP:3011` (same as `RWPTMS_WS_URL`; Socket.IO uses HTTP URL + upgrade) |
| LiveKit client | `ws://YOUR_PUBLIC_IP:7880` (same host/port as `LIVEKIT_WS_URL`) |

Rebuild or configure your SPA env so the API base URL and WS URL match the table. This setup is **HTTP only** (no TLS); switch to **HTTPS/WSS + Nginx** (section 8) when you have a domain.

## 3. Clone the backend

```bash
git clone <your-repo-url> rwptms-backend
cd rwptms-backend/rwptms
```

## 4. Create the production env file

Copy the template and replace every placeholder:

```bash
cp .env.production.example .env.production
```

Important values — edit `.env.production` in the same style as local `.env`. Example below uses server IP **YOUR_PUBLIC_IP** (replace with your IP or domain; add HTTPS/WSS when you terminate TLS on Nginx).

```env
NODE_ENV=production

# Public URLs (emails, invite links, clients — match Nginx listeners)
PUBLIC_APP_URL=http://YOUR_PUBLIC_IP:5173
RESET_PASSWORD_BASE_URL=http://YOUR_PUBLIC_IP:5173
# Use explicit ports when not using Nginx on 80/443 (see "Public IP, no domain yet" below)
GATEWAY_URL=http://YOUR_PUBLIC_IP:3000
RWPTMS_WS_URL=http://YOUR_PUBLIC_IP:3011
LIVEKIT_WS_URL=ws://YOUR_PUBLIC_IP:7880

GATEWAY_PORT=3000
PORT=3000
CORS_ORIGINS=http://YOUR_PUBLIC_IP:5173,http://YOUR_PUBLIC_IP:3000
WS_CORS_ORIGINS=http://YOUR_PUBLIC_IP:5173
WS_PORT=3011
COMM_HTTP_PORT=3012

# Internal (Docker service names — keep when using docker-compose.prod.yml)
NATS_URL=nats://nats:4222
REDIS_URL=redis://redis:6379

POSTGRES_USER=rwptms
POSTGRES_PASSWORD=change-this-postgres-password

AUTH_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-auth:5432/rwptms_auth
USERS_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-users:5432/rwptms_users
PROJECTS_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-projects:5432/rwptms_projects
TASKS_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-tasks:5432/rwptms_tasks
TIME_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-time:5432/rwptms_time
AGENT_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-agent:5432/rwptms_agent
SCREENSHOTS_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-screenshots:5432/rwptms_screenshots
REPORTS_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-reports:5432/rwptms_reports
NOTIF_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-notif:5432/rwptms_notif
ADMIN_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-admin:5432/rwptms_admin
COMM_DB_URL=postgresql://rwptms:change-this-postgres-password@postgres-comm:5432/rwptms_comm

# JWT: paths inside the container (Compose mounts ./secrets to /run/secrets)
JWT_ACCESS_SECRET=/run/secrets/jwt-access-private.pem
JWT_PUBLIC_KEY=/run/secrets/jwt-access-public.pem
MFA_ENCRYPTION_KEY=replace-with-64-char-hex-key

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@example.com
SMTP_PASS=replace-with-smtp-password
MAIL_FROM=RWPTMS <no-reply@taskio.com>


S3_ENDPOINT=minio
MINIO_ENDPOINT=minio
MINIO_PORT=9000
MINIO_ACCESS_KEY=rwptms
MINIO_SECRET_KEY=change-this-minio-password
S3_BUCKET=rwptms-screenshots
MINIO_BUCKET=rwptms-screenshots
S3_REGION=us-east-1
S3_USE_SSL=false
S3_FORCE_PATH_STYLE=true
SCREENSHOT_SIGNING_KEY=replace-with-a-long-random-signing-key

LIVEKIT_API_KEY=livekit-production-key
LIVEKIT_API_SECRET=replace-with-a-long-livekit-secret
LIVEKIT_USE_EXTERNAL_IP=true
LIVEKIT_RTC_PORT_RANGE_START=50000
LIVEKIT_RTC_PORT_RANGE_END=60000
```

Replace every `change-this-*` and `replace-with-*` value with strong secrets. If the frontend is served on port 80 only, set `PUBLIC_APP_URL` and `RESET_PASSWORD_BASE_URL` to `http://YOUR_PUBLIC_IP` (no port). When you use a domain and HTTPS, use `https://` / `wss://` for the same variables.

### Generating `MFA_ENCRYPTION_KEY`, `SCREENSHOT_SIGNING_KEY`, and LiveKit keys on the server

Run these on the Ubuntu machine (SSH session is fine). Copy the output into `.env.production` as a single line each.

| Variable | What it is | Command |
|----------|------------|---------|
| `MFA_ENCRYPTION_KEY` | Exactly **64 hex characters** (32 random bytes) for AES-256-GCM | `openssl rand -hex 32` |
| `SCREENSHOT_SIGNING_KEY` | Long random secret for HMAC on signed screenshot URLs (32+ characters) | `openssl rand -hex 32` (or `openssl rand -base64 48`) |
| `LIVEKIT_API_KEY` | Short **public** API key name LiveKit and the app both use (letters, numbers, underscores) | Choose a name, e.g. `rwptms_livekit`, or `openssl rand -hex 8` |
| `LIVEKIT_API_SECRET` | **Private** secret paired with that key (must match LiveKit config) | `openssl rand -hex 32` |

Example one-liner to print suggested values (paste into your editor, then remove quotes if needed):

```bash
echo "MFA_ENCRYPTION_KEY=$(openssl rand -hex 32)"
echo "SCREENSHOT_SIGNING_KEY=$(openssl rand -hex 32)"
echo "LIVEKIT_API_KEY=rwptms_$(openssl rand -hex 8)"
echo "LIVEKIT_API_SECRET=$(openssl rand -hex 32)"
```

Use the **same** `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` in `.env.production` as what the LiveKit container expects. The production Compose file builds LiveKit’s `keys:` block from these two variables, so you do not need to edit `livekit.yaml` by hand.

## 5. Create JWT key files

The app expects RSA key files mounted from `./secrets`.

```bash
mkdir -p secrets
openssl genrsa -out secrets/jwt-access-private.pem 4096
openssl rsa -in secrets/jwt-access-private.pem -pubout -out secrets/jwt-access-public.pem
chmod 600 secrets/jwt-access-private.pem secrets/jwt-access-public.pem
```

The default production env file already points to:

- `/run/secrets/jwt-access-private.pem`
- `/run/secrets/jwt-access-public.pem`

## 6. DNS you should have before go-live

Create DNS records for:

- `api.example.com` -> this Ubuntu server
- `ws.example.com` -> this Ubuntu server
- `rtc.example.com` -> this Ubuntu server
- `app.example.com` -> your frontend host

Replace these names with your real domains in `.env.production` and the Nginx config.

## 7. Start the stack

Build and start everything:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Run all database migrations:

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
```

### First deploy: create tables when there are no migration files

`migration:run` only applies **checked-in** migration SQL. If the repo has **no** migration files (only empty `migrations/` folders), `migrate:all` will finish quickly with “No migrations are pending” and leave **only** the `migrations` bookkeeping table—**not** `auth_users`, `organizations`, etc. Symptom: register/login may appear to work (or partially), while most APIs return **500** (missing relations).

For a **one-time bootstrap** on **empty** databases, run TypeORM **`schema:sync`** for every service (creates tables from entities). **Do not** use this on databases you already manage with real migrations; prefer generating migrations from entities for ongoing changes.

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml build migrations
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations pnpm schema:sync:all
```

Optional: limit to a few services: `-e SCHEMA_SYNC_SERVICES=auth-svc,user-svc` on the `run` command.

Verify (example):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml exec postgres-auth \
  psql -U rwptms -d rwptms_auth -c '\dt'
```

You should see entity tables, not only `migrations`.

**Important:** `docker compose run migrations` uses the **Docker image** (`rwptms-backend:local`), not your host `git` tree. **`git pull` alone does nothing inside the container.** After every pull, rebuild before migrating:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml build migrations
# If you suspect stale layers (migrations still look “old”):
docker compose --env-file .env.production -f docker-compose.prod.yml build --no-cache migrations
```

**Sanity check:** when the first service runs, the log must show **`bash ./scripts/typeorm-cli.sh`** (which runs **ts-node** with **`tsconfig.typeorm.json`** so TypeORM can read **`@Column()`** metadata). If you still see **`tsx`** or **`typeorm-ts-node-commonjs`** in the printed command, the image was not rebuilt—**stop** and run **`build`** again.

**Exit code 137** (`Killed`) means **SIGKILL**, usually **out-of-memory** (cgroup **`mem_limit`** or the whole host). The migration service defaults to **`mem_limit: 4g`** and **`NODE_OPTIONS=--max-old-space-size=3072`**. **ts-node** uses more RAM than **tsx** but is required for decorator metadata; if 137 persists, raise both values together or free RAM on the VM.

First run can take **several minutes** (ten services × TypeORM + **ts-node** compile). **Not** 30+ minutes — if it hangs that long, press **Ctrl+C**, ensure **`AUTH_DB_URL`** / other `*_DB_URL` values use Docker hostnames (`postgres-auth`, …) not `localhost`, and rebuild the image after `git pull` so **`pnpm`**, **`scripts/typeorm-cli.sh`**, **`tsconfig.typeorm.json`**, and the lockfile match the repo. Do **not** set **`TS_NODE_TRANSPILE_ONLY=1`** for migrations: TypeORM needs **`emitDecoratorMetadata`** from a full TypeScript compile.

If Corepack asks `? Do you want to continue? [Y/n]`, type **`y`** or use an updated `docker-compose.prod.yml` where the **`migrations`** service sets **`COREPACK_ENABLE_DOWNLOAD_PROMPT=0`** (non-interactive).

### Migrations without freezing the VM

The **`migrations`** service is capped (**`mem_limit` / `cpus`**) and runs **`nice`** so a long **`migrate:all`** is less likely to starve Postgres or your app containers. Rebuild the image after **`git pull`** so **`typeorm-cli.sh`**, **`tsconfig.typeorm.json`**, and the lockfile are inside the image.

**If the server becomes unresponsive during migrations:** press **Ctrl+C** in that terminal, wait for the one-off container to exit, then either run **one database at a time** (see below) or temporarily stop heavy app containers, run migrations, and start them again:

```bash
cd /path/to/rwptms/rwptms
docker compose --env-file .env.production -f docker-compose.prod.yml stop gateway ws-gateway-1 ws-gateway-2 auth-svc user-svc project-svc task-svc time-svc agent-svc screenshot-svc report-svc notif-svc admin-svc comm-svc
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
docker compose --env-file .env.production -f docker-compose.prod.yml up -d
```

**Run only some services** (comma-separated, no spaces):

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm -e MIGRATION_SERVICES=auth-svc,agent-svc migrations
```

**Single service** (override the default command):

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations pnpm migration:run:agent-svc
```

**Clean up stuck one-off containers** (safe; does not remove volumes):

```bash
docker container prune -f
```

If a migration exits with **JavaScript heap out of memory** or **137**, raise **`NODE_OPTIONS`** and **`mem_limit`** together in **`docker-compose.prod.yml`** (defaults are already **3072** / **4g**), rebuild **`migrations`**, and retry.

Check status:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml ps
docker compose --env-file .env.production -f docker-compose.prod.yml logs -f gateway
```

### Verify the backend responds

The gateway is bound to **loopback only** (`127.0.0.1:${GATEWAY_PORT:-3000}`), so test **on the server** first:

```bash
# Should print: Hello World!
curl -sS http://127.0.0.1:3000/

# OpenAPI JSON (for codegen / sanity check)
curl -sS -o /dev/null -w "%{http_code}\n" http://127.0.0.1:3000/api/docs-json
```

Swagger UI (from a browser on the server, or via SSH port forward): `http://127.0.0.1:3000/api/docs`

If you have not run migrations yet, auth and other routes may fail until you run:

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
```

If migrations report “No migrations are pending” but `\dt` in Postgres still shows almost no tables, run the **initial schema bootstrap** (`schema:sync:all`) as in the subsection above.

**From your laptop** (public IP), the API is **not** exposed on `3000` until Nginx (or another reverse proxy) forwards to `127.0.0.1:3000`. That is intentional: Compose maps the gateway as `127.0.0.1:${GATEWAY_PORT}` so nothing listens on the public interface—`curl http://127.0.0.1:3000` on the server works, but `http://YOUR_PUBLIC_IP:3000` from a browser gets **connection timed out** (opening the port in `ufw` does not change Docker’s bind address). After Nginx is configured, test: `curl http://YOUR_PUBLIC_IP/` or your domain. You can also use an SSH tunnel: `ssh -L 3000:127.0.0.1:3000 user@server` then open `http://localhost:3000` locally.

To expose the API directly on the public IP without Nginx (testing only), set in `.env.production`: `GATEWAY_BIND_ADDR=0.0.0.0` (and optionally `WS_BIND_ADDR=0.0.0.0` for Socket.IO), then `docker compose ... up -d --force-recreate gateway ws-gateway-1 ws-gateway-2`.

The `package.json` shortcuts are also available:

```bash
pnpm docker:prod:up
pnpm docker:prod:migrate
pnpm docker:prod:schema-sync
pnpm docker:prod:logs
```

## 8. Configure Nginx reverse proxy (golden path)

Traffic flow: **browser → Nginx (80/443 on the public IP) → `127.0.0.1:3000` / `3011` / `7880` (Docker on loopback)**. Keep **`GATEWAY_BIND_ADDR`** / **`WS_BIND_ADDR`** at the default **`127.0.0.1`**; do not rely on `0.0.0.0` for production.

### 8.1 Order of operations

1. **DNS (section 6):** Point `api`, `ws`, and `rtc` hostnames at this server’s **public** IP (A records). For TLS, names must resolve before Certbot runs.
2. **Backend `.env.production`:** Set public URLs to **https / wss** and the **same hostnames** you will use in Nginx (see 8.3).
3. **Docker stack running:** `curl http://127.0.0.1:3000/` works on the server (section 7).
4. **Nginx:** Install site config, `nginx -t`, `reload`.
5. **Certbot:** Issue certificates for those hostnames.
6. **Restart backend** if you changed `.env.production` after Certbot: `docker compose ... up -d --force-recreate` for services that read `CORS_ORIGINS` / URLs at startup.
7. **Frontend:** Build with env vars pointing at **https://api…** and **wss://ws…** (see 8.4).

### 8.2 Install the sample vhosts

The sample defines **three** `server_name` blocks: HTTP API (`api.example.com` → gateway `:3000`), Socket.IO (`ws.example.com` → **two** `ws-gateway` instances on `:3011` and `:3013` with `ip_hash` sticky sessions), LiveKit signaling (`rtc.example.com` → `:7880`). Copy it and **replace every `example.com` name** with yours.

```bash
cd /path/to/rwptms-backend/rwptms
sudo cp deploy/nginx/rwptms.conf.example /etc/nginx/sites-available/rwptms.conf
# Edit server_name values if needed:
sudo nano /etc/nginx/sites-available/rwptms.conf
sudo ln -sf /etc/nginx/sites-available/rwptms.conf /etc/nginx/sites-enabled/rwptms.conf
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t
sudo systemctl reload nginx
```

Test from your laptop (HTTP first, before TLS):

```bash
curl -sS -o /dev/null -w "%{http_code}\n" http://api.yourdomain.com/
```

You should see `200` (or the gateway’s root response). If this fails, fix DNS or Nginx before Certbot.

### 8.3 Backend env must match the proxy

Align **`.env.production`** with the hostnames and schemes Nginx exposes:

| Variable | Typical production value |
|----------|---------------------------|
| `PUBLIC_APP_URL` | `https://app.yourdomain.com` (where users open the SPA) |
| `RESET_PASSWORD_BASE_URL` | Same as `PUBLIC_APP_URL` unless the reset page lives elsewhere |
| `GATEWAY_URL` | `https://api.yourdomain.com` (REST + Swagger under this host) |
| `RWPTMS_WS_URL` | `wss://ws.yourdomain.com` (Socket.IO; must be **wss** after TLS) |
| `LIVEKIT_WS_URL` | `wss://rtc.yourdomain.com` (LiveKit over TLS) |
| `CORS_ORIGINS` | Comma-separated **exact** SPA origins, e.g. `https://app.yourdomain.com` |
| `WS_CORS_ORIGINS` | Same as `CORS_ORIGINS` unless you have a reason to differ |

After edits: `docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate` (at least `gateway`, `ws-gateway-1`, `ws-gateway-2`, and any service that sends email links).

### 8.4 What to set on the frontend

The frontend must call the **public** API and WebSocket URLs (the Nginx hostnames), **not** `127.0.0.1` and not raw `:3000` on the VM.

- **REST / axios / fetch base URL:** `https://api.yourdomain.com` (same origin as `GATEWAY_URL`).
- **Socket.IO client URL:** `wss://ws.yourdomain.com` (same as `RWPTMS_WS_URL`). If your client library takes an HTTP URL, use `https://ws.yourdomain.com` and ensure the server answers WebSocket upgrades on that host (the sample Nginx block does).
- **LiveKit / RTC:** Use `LIVEKIT_WS_URL` (or equivalent env in the frontend) as **`wss://rtc.yourdomain.com`**.

How you inject these depends on the framework (e.g. Vite: `VITE_API_URL`, `VITE_WS_URL` in `.env.production` at **build** time). Rebuild the SPA after changing them.

### 8.5 TLS with Certbot

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.yourdomain.com -d ws.yourdomain.com -d rtc.yourdomain.com
```

Certbot edits the Nginx server blocks to listen on 443 and redirect HTTP. Renewals are automatic via systemd timer.

### 8.6 Firewall

Allow **80** and **443** (and SSH). You do **not** need to open **3000** or **3011** on the public interface when using loopback binding + Nginx (section 2).

## 9. LiveKit notes

Production voice needs **signaling (TCP)**, **ICE over TCP fallback (TCP 7881)**, and **UDP RTP** all reachable:

- `rtc.example.com` should proxy **WebSocket signaling** to `127.0.0.1:7880` (same long timeouts as Socket.IO).
- **TCP `7881`**: ICE/TCP media fallback when UDP is filtered (corporate Wi‑Fi). Must be open on the host and cloud security group.
- **UDP `7882`**: auxiliary LiveKit UDP (published in Compose).
- **UDP `50000–60000`** (or whatever you set for `LIVEKIT_RTC_PORT_RANGE_*`): WebRTC media ports; must match Compose and be open end-to-end.
- **`LIVEKIT_USE_EXTERNAL_IP=true`** is correct for a machine with a stable public IP and correct STUN discovery.
- If some participants still get one-way audio or no audio, set **`LIVEKIT_NODE_IP`** to the server’s **public IPv4** in `.env.production`. The Compose script then sets `use_external_ip: false` and advertises that IP in ICE candidates (fixes many NAT / wrong-STUN cases).
- **`comm-svc`** talks to LiveKit over HTTP for room APIs: if you only set `LIVEKIT_WS_URL=wss://rtc…`, you may omit `LIVEKIT_HTTP_URL`; it defaults to `https://rtc…` derived from the WebSocket URL (avoid leaving `LIVEKIT_HTTP_URL` on `http://localhost:7880` in production).

### 9.1 Embedded TURN over TLS (recommended for production)

Many corporate / hotel / mobile networks block UDP entirely or use symmetric NAT, which breaks plain WebRTC. The LiveKit container has a **built-in TURN server** that, when enabled, gives every client a working media path over **TLS:5349 (or 443)** and falls back to **UDP:3478**. Enable it on a real production deployment.

**1. DNS** — point `turn.example.com` (or reuse `rtc.example.com` on different ports) at this server. Same A record style as `api`/`ws`/`rtc`.

**2. TLS certificate** — issue a cert for the TURN host:

```bash
sudo systemctl stop nginx                                  # only if you reuse 80/tcp for the standalone challenge
sudo certbot certonly --standalone -d turn.example.com
sudo systemctl start nginx
```

If you would rather keep nginx running, use the webroot or DNS plugin (`certbot certonly --nginx -d turn.example.com` works once nginx serves the host). Renewals are handled by the systemd timer Certbot installs.

**3. Stage the cert for the LiveKit container** (Docker mounts `./secrets/turn` as `/run/turn:ro`):

```bash
cd /path/to/rwptms-backend/rwptms
mkdir -p secrets/turn
sudo cp /etc/letsencrypt/live/turn.example.com/fullchain.pem secrets/turn/
sudo cp /etc/letsencrypt/live/turn.example.com/privkey.pem  secrets/turn/
sudo chown "$USER:$USER" secrets/turn/*.pem
sudo chmod 644 secrets/turn/fullchain.pem
sudo chmod 600 secrets/turn/privkey.pem
```

Add a Certbot `deploy-hook` to copy + reload after each renewal, e.g. `/etc/letsencrypt/renewal-hooks/deploy/livekit-turn.sh`:

```bash
#!/bin/sh
set -e
cp -L /etc/letsencrypt/live/turn.example.com/fullchain.pem /path/to/rwptms-backend/rwptms/secrets/turn/fullchain.pem
cp -L /etc/letsencrypt/live/turn.example.com/privkey.pem  /path/to/rwptms-backend/rwptms/secrets/turn/privkey.pem
chmod 644 /path/to/rwptms-backend/rwptms/secrets/turn/fullchain.pem
chmod 600 /path/to/rwptms-backend/rwptms/secrets/turn/privkey.pem
docker compose --env-file /path/to/rwptms-backend/rwptms/.env.production -f /path/to/rwptms-backend/rwptms/docker-compose.prod.yml restart livekit
```

`chmod +x` it.

**4. `.env.production`** — turn it on:

```env
LIVEKIT_TURN_ENABLED=true
LIVEKIT_TURN_DOMAIN=turn.example.com
LIVEKIT_TURN_TLS_PORT=5349
LIVEKIT_TURN_UDP_PORT=3478
# Set LIVEKIT_TURN_TLS_PORT=443 only if nginx does NOT bind 443 on this host (e.g. dedicated TURN box).
```

**5. Open the firewall** (ufw + cloud NSG):

```bash
sudo ufw allow 3478/udp
sudo ufw allow 5349/tcp
sudo ufw allow 5349/udp
sudo ufw reload
```

**6. Apply**:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --force-recreate livekit
```

Verify the TURN listener:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=50 livekit | grep -i turn
ss -lntu | grep -E '5349|3478'
```

The LiveKit JS SDK auto-discovers the TURN server from the signaling response — no frontend changes are needed.

### 9.2 Verify ICE in real sessions

After at least one user joins a voice room, check what path was actually used:

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=200 comm-svc | grep voice.diagnostic
```

The frontend POSTs to `POST /v1/comm/voice/{roomId}/diagnostics` (Swagger: *Communication — Voice → submitDiagnostics*) with the *selected* candidate-pair from `RTCPeerConnection.getStats()`. `comm-svc` logs each report and emits `comm.voice.diagnostic_recorded` over NATS. Reports with `selectedPairType=relay`, `rttMs > 200`, or `packetLossPct > 5` are logged at **warn** so you can grep for `voice.diagnostic degraded` in container logs.

LiveKit also exposes Prometheus metrics on **TCP 6789** (bound to `127.0.0.1` by default — set `LIVEKIT_METRICS_BIND_ADDR=0.0.0.0` to scrape from another host, or scrape it from any container on the `rwptms_network`):

```bash
curl -sS http://127.0.0.1:6789/metrics | head -40
```

## 9.3 NATS network isolation (required)

NATS is the internal RPC bus. Handlers now require `orgId` in payloads where applicable, and `user.get_org_by_id` requires an allowlisted `callerService`. **Defense in depth still requires network isolation + NATS auth.**

**Production rules:**

| Rule | Why |
|------|-----|
| **Never expose TCP 4222 or 8222 to the public internet** | NATS must not be reachable outside the VPC |
| **Enable NATS user/password auth** (`nats.conf` + `NATS_URL=nats://user:pass@nats:4222`) | See repo root `nats.conf` for local dev template |
| Bind NATS only on the Docker `rwptms_network` / private VPC | Gateway + microservices are the only clients |
| Block `4222`/`8222` in cloud security groups and host firewall | `ufw deny 4222`, `ufw deny 8222` on the host if ports are mapped |
| **Sign off in writing** that security groups block 4222 from `0.0.0.0/0` | Ambiguity is the risk — verify in AWS/Azure/GCP console, not assumptions |

**Verify (production host):**

```bash
# From outside the server — must fail / timeout
nc -zv YOUR_PUBLIC_IP 4222

# From gateway container — must succeed
docker compose --env-file .env.production -f docker-compose.prod.yml exec gateway sh -c 'nc -zv nats 4222'
```

**High-risk internal subjects** (safe only behind network isolation):

- `task.list_for_kanban`
- `user.get_org_by_id`
- `project.*` count/list handlers without org guard

**Follow-up hardening:** enable NATS NKeys / account auth per service (optional Phase 2).

## 10. Backups and updates

Back up these things regularly:

- `secrets/`
- `.env.production`
- Docker volumes for Postgres, MinIO, Redis, and NATS

Update flow:

```bash
git pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
```

## 11. Billing & SaaS Setup

After the initial deployment, complete these steps to enable the billing system.

### 11.1 Stripe configuration

1. Create a [Stripe account](https://dashboard.stripe.com/register) if you don't have one.
2. Go to **Developers → API keys** and copy the secret key (starts with `sk_live_...` for production).
3. In **Developers → Webhooks**, add an endpoint: `https://api.taskio.digital/stripe/webhook` (or your domain).
   Enable these events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.payment_succeeded`, `invoice.payment_failed`.
4. Copy the webhook signing secret (`whsec_...`).
5. Add to `.env.production`:

```bash
BILLING_DB_URL=postgresql://rwptms_billing:PASSWORD@postgres-billing:5432/rwptms_billing
STRIPE_SECRET_KEY=sk_live_...
STRIPE_PUBLISHABLE_KEY=pk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
BILLING_HTTP_PORT=3020
DEPLOYMENT_MODE=cloud_saas
PUBLIC_APP_URL=https://taskio.digital
```

### 11.2 SaaS schema deploy order (first-time or upgrade)

Run these steps in order before restarting application containers:

**Step 1 — user-svc migration** (adds `tenant_tier`, `db_connection_key`, `custom_domain` to `organizations`):

```bash
pnpm migration:run:user-svc
# or inside the ops migrations container:
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm migration:run:user-svc
```

**Step 2 — billing-svc migration** (creates all 9 billing tables):

```bash
pnpm migration:run:billing-svc
```

**Step 3 — restart billing-svc** (runs SeedService on start to populate Free/Team/Business/Enterprise plan matrix):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml restart billing-svc
```

**Step 4 — backfill existing orgs** (assigns free subscriptions to all orgs without one):

```bash
# Dry run first — review the output
pnpm backfill:billing-orgs -- --dry-run
# Apply: use --grandfather-business to auto-upgrade orgs with agent activity
pnpm backfill:billing-orgs -- --plan=free --grandfather-business
```

For paying customers, super-admin-override their plans after backfill:

```bash
curl -X PATCH https://api.taskio.digital/v1/super-admin/orgs/{orgId}/subscription \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT" \
  -H "Content-Type: application/json" \
  -d '{"planSlug":"business","seats":20,"status":"active"}'
```

**Step 5 — restart gateway** (connects to new NATS event subscriptions for entitlement cache invalidation):

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml restart gateway
```

**Step 6 — run smoke test** to verify the end-to-end flow:

```bash
GATEWAY_URL=https://api.taskio.digital \
  SMOKE_SUPER_ADMIN_TOKEN=$SUPER_ADMIN_JWT \
  pnpm smoke:test -- --skip-stripe
```

**Step 7 — notify users** to re-login so their JWT picks up the new `entitlements` and `orgPlan` claims.

### 11.3 Run all remaining migrations

```bash
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
```

This also creates the `billing` database tables and seeds the Free/Team/Business/Enterprise plan matrix.

### 11.4 Publish plans to Stripe

After migrations, use the super-admin Plan Builder API to sync plans to Stripe:

```bash
# Get a super-admin JWT, then for each plan slug:
curl -X POST https://api.taskio.digital/v1/super-admin/plans/{planId}/publish \
  -H "Authorization: Bearer $SUPER_ADMIN_JWT"
```

This creates Stripe Products and Prices for each plan and stores the Stripe IDs.

### 11.5 Provision an Enterprise dedicated database

When closing an Enterprise deal, run the provisioning script on the host:

```bash
ORG_ID=<uuid> ORG_SLUG=<slug> POSTGRES_PASS=<superuser_password> \
  bash rwptms/scripts/provision-enterprise-db.sh
```

Follow the printed instructions to set the org's `tenant_tier` and add the connection key to `.env.production`.

### 11.6 Wildcard DNS for workspace subdomains

See `docs/deployment/wildcard-dns-setup.md` for the full guide. The short version:

1. Add `A *.taskio.digital → YOUR_SERVER_IP` in GoDaddy DNS.
2. Obtain a wildcard TLS certificate with Certbot + Cloudflare DNS plugin.
3. Update the Nginx config to extract the subdomain and proxy to the gateway.

All new workspaces get a subdomain automatically on signup — no manual DNS changes needed.

## 12. Troubleshooting

- **Login works but many `/v1/...` routes return 500:** Often the service databases have no entity tables (only `migrations`). Confirm with `psql ... \dt` on `postgres-auth`, `postgres-users`, etc. If tables are missing, run **`pnpm schema:sync:all`** once inside the ops migrations container (see “First deploy: create tables when there are no migration files”), then retry the app.
- **All app containers `Restarting` / `curl` to port 3000 fails:** Inspect logs first: `sudo docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=80 gateway` (and `auth-svc`, `ws-gateway-1`, `ws-gateway-2`). Typical causes:
  - **JWT files missing:** On the host, `rwptms/secrets/jwt-access-private.pem` and `jwt-access-public.pem` must exist (Compose mounts `./secrets` → `/run/secrets`). Paths in `.env.production` should be `/run/secrets/jwt-access-*.pem`.
  - **`CORS_ORIGINS` empty:** With `NODE_ENV=production`, the gateway refuses to start without `CORS_ORIGINS`. Set it to your frontend origin(s), comma-separated. Set `WS_CORS_ORIGINS` the same way (or it falls back to `CORS_ORIGINS` in code for Socket.IO).
  - **Database URLs still use `localhost`:** Inside Docker, use hostnames like `postgres-auth`, `postgres-users`, … and port `5432`, not `localhost:5433`. Must match `POSTGRES_PASSWORD` in the URL and in Compose.
  - **LiveKit restarting:** Ensure `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set in `.env.production`. The official image uses `ENTRYPOINT /livekit-server`, so Compose must set `entrypoint: ["/bin/sh", "-c"]` and pass the config script as `command`, or the shell script is wrongly passed as arguments to `livekit-server`. Use an updated `docker-compose.prod.yml` with that `entrypoint` and a multiline shell script (YAML `>` folded heredocs also break `<<EOF`).
  - **`Cannot find module '/app/dist/apps/.../main'`:** Nest compiles to `dist/apps/<name>/src/main.js`. Compose should use `node dist/apps/<name>/src/main`. If logs still show `.../main` without `/src/`, your **`docker-compose.prod.yml` on the server is outdated** (Compose `command` overrides the image `CMD` — rebuilding the image alone does not fix a stale compose file). Fix: `git pull` in `rwptms/` **or** copy the updated compose from your repo, then `docker compose ... up -d --force-recreate gateway`. Alternatively, pull the latest `Dockerfile`: the build adds `dist/apps/<name>/main.js` → `src/main.js` symlinks so the old `.../main` command works after `docker compose ... build --no-cache`.
- **`ERR_PNPM_OUTDATED_LOCKFILE` / `pnpm-lock.yaml is not up to date with package.json` during `docker compose build`:** The server must have the **same** `pnpm-lock.yaml` as `package.json` (both are copied into the image; `pnpm install --frozen-lockfile` refuses a mismatch). Fix: `git pull` so you get the latest `pnpm-lock.yaml`, or copy both files from your dev machine together. Do **not** deploy only `package.json`. To verify before building: `grep -A1 '^      dotenv:' pnpm-lock.yaml` should list `dotenv` under `importers: .: dependencies`. If you develop on the server, run `pnpm install` in `rwptms/` once to refresh the lockfile, then rebuild.
- **`failed to resolve reference ... minio/minio:... not found`:** The image tag must exist on [Docker Hub `minio/minio` tags](https://hub.docker.com/r/minio/minio/tags). Set `MINIO_IMAGE` in `.env.production` to a valid `RELEASE.*` tag (the repo default is pinned in `docker-compose.prod.yml`), then run `docker compose pull` and `up` again.
- Browser blocked by CORS: verify `CORS_ORIGINS` and `WS_CORS_ORIGINS` list the **frontend page origin** (scheme + host + port), not the API port. For temporary wide-open testing, set both to `*` (the server reflects the request `Origin`, which works with cookies/credentials). Prefer explicit origins when you have a domain.
- Wrong links in emails: verify `PUBLIC_APP_URL`, `RESET_PASSWORD_BASE_URL`, and `GATEWAY_URL`.
- Password reset emails point to localhost: `RESET_PASSWORD_BASE_URL` is missing or wrong.
- Socket.IO connection fails behind TLS: verify the `ws.example.com` Nginx block and `RWPTMS_WS_URL`.
- LiveKit connects but no media or not everyone hears each other: open **TCP 7880, TCP 7881, UDP 7882, UDP `LIVEKIT_RTC_PORT_RANGE_*`** on the host **and** the cloud NSG/security group; confirm `LIVEKIT_WS_URL` / `LIVEKIT_HTTP_URL` point at the public rtc host; try **`LIVEKIT_NODE_IP=<public IPv4>`** if ICE candidates look wrong in `chrome://webrtc-internals`. If a subset of users on corporate / cellular networks still cannot hear, enable the embedded TURN server (section 9.1) — it is the canonical fix for symmetric-NAT / UDP-blocked clients. Confirm via `comm-svc` logs that `voice.diagnostic` reports show `selectedPairType=relay` for those clients.
- Invite/task emails use the wrong hostname: verify `PUBLIC_APP_URL`.
