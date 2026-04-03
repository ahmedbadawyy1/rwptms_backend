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
sudo ufw allow 7881/tcp
sudo ufw allow 7882/udp
sudo ufw allow 50000:50100/udp
sudo ufw enable
```

The production Compose file keeps the API, Socket.IO gateway, comm webhook, and MinIO admin ports bound to `127.0.0.1`, so they are not exposed directly.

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

Important values — edit `.env.production` in the same style as local `.env`. Example below uses server IP **20.109.33.156** (replace with your IP or domain; add HTTPS/WSS when you terminate TLS on Nginx).

```env
NODE_ENV=production

# Public URLs (emails, invite links, clients — match Nginx listeners)
PUBLIC_APP_URL=http://20.109.33.156:5173
RESET_PASSWORD_BASE_URL=http://20.109.33.156:5173
GATEWAY_URL=http://20.109.33.156
RWPTMS_WS_URL=ws://20.109.33.156
LIVEKIT_WS_URL=ws://20.109.33.156:7880

GATEWAY_PORT=3000
PORT=3000
CORS_ORIGINS=http://20.109.33.156:5173,http://20.109.33.156:3000
WS_CORS_ORIGINS=http://20.109.33.156:5173
WS_PORT=3011
COMM_HTTP_PORT=3012

# Internal (Docker service names — keep when using docker-compose.prod.yml)
NATS_URL=nats://nats:4222
REDIS_URL=redis://redis:6379

POSTGRES_USER=rwptms
POSTGRES_PASSWORD=rwptms_secret

AUTH_DB_URL=postgresql://rwptms:rwptms_secret@postgres-auth:5432/rwptms_auth
USERS_DB_URL=postgresql://rwptms:rwptms_secret@postgres-users:5432/rwptms_users
PROJECTS_DB_URL=postgresql://rwptms:rwptms_secret@postgres-projects:5432/rwptms_projects
TASKS_DB_URL=postgresql://rwptms:rwptms_secret@postgres-tasks:5432/rwptms_tasks
TIME_DB_URL=postgresql://rwptms:rwptms_secret@postgres-time:5432/rwptms_time
AGENT_DB_URL=postgresql://rwptms:rwptms_secret@postgres-agent:5432/rwptms_agent
SCREENSHOTS_DB_URL=postgresql://rwptms:rwptms_secret@postgres-screenshots:5432/rwptms_screenshots
REPORTS_DB_URL=postgresql://rwptms:rwptms_secret@postgres-reports:5432/rwptms_reports
NOTIF_DB_URL=postgresql://rwptms:rwptms_secret@postgres-notif:5432/rwptms_notif
ADMIN_DB_URL=postgresql://rwptms:rwptms_secret@postgres-admin:5432/rwptms_admin
COMM_DB_URL=postgresql://rwptms:rwptms_secret@postgres-comm:5432/rwptms_comm

# JWT: paths inside the container (Compose mounts ./secrets to /run/secrets)
JWT_ACCESS_SECRET=/run/secrets/jwt-access-private.pem
JWT_PUBLIC_KEY=/run/secrets/jwt-access-public.pem
MFA_ENCRYPTION_KEY=replace-with-64-char-hex-key

SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=ahmedbadwee2@gmail.com
SMTP_PASS=bdyx nzen oxzp priz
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
LIVEKIT_RTC_PORT_RANGE_END=50100
```

Replace every `change-this-*` and `replace-with-*` value with strong secrets. If the frontend is served on port 80 only, set `PUBLIC_APP_URL` and `RESET_PASSWORD_BASE_URL` to `http://20.109.33.156` (no port). When you use a domain and HTTPS, use `https://` / `wss://` for the same variables.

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

**From your laptop** (public IP), the API is **not** exposed on `3000` until Nginx (or another reverse proxy) forwards to `127.0.0.1:3000`. After Nginx is configured, test: `curl http://YOUR_PUBLIC_IP/` or your domain. You can also use an SSH tunnel: `ssh -L 3000:127.0.0.1:3000 user@server` then open `http://localhost:3000` locally.

The `package.json` shortcuts are also available:

```bash
pnpm docker:prod:up
pnpm docker:prod:migrate
pnpm docker:prod:logs
```

## 8. Configure Nginx reverse proxy

Use the sample file at `deploy/nginx/rwptms.conf.example` as your starting point.

Install it:

```bash
sudo cp deploy/nginx/rwptms.conf.example /etc/nginx/sites-available/rwptms.conf
sudo ln -s /etc/nginx/sites-available/rwptms.conf /etc/nginx/sites-enabled/rwptms.conf
sudo nginx -t
sudo systemctl reload nginx
```

Replace the example domains with your real ones first.

Then add TLS. The usual approach is Certbot:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d api.example.com -d ws.example.com -d rtc.example.com
```

## 9. LiveKit notes

Production voice requires both reverse proxying and direct UDP access:

- `rtc.example.com` should proxy to `127.0.0.1:7880`.
- `7882/udp` must be reachable from the internet.
- `50000-50100/udp` must be reachable from the internet.
- `LIVEKIT_USE_EXTERNAL_IP=true` is the right default for a public server.

If voice works locally but not remotely, firewall and UDP rules are the first things to verify.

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

## 11. Troubleshooting

- **All app containers `Restarting` / `curl` to port 3000 fails:** Inspect logs first: `sudo docker compose --env-file .env.production -f docker-compose.prod.yml logs --tail=80 gateway` (and `auth-svc`, `ws-gateway`). Typical causes:
  - **JWT files missing:** On the host, `rwptms/secrets/jwt-access-private.pem` and `jwt-access-public.pem` must exist (Compose mounts `./secrets` → `/run/secrets`). Paths in `.env.production` should be `/run/secrets/jwt-access-*.pem`.
  - **`CORS_ORIGINS` empty:** With `NODE_ENV=production`, the gateway refuses to start without `CORS_ORIGINS`. Set it to your frontend origin(s), comma-separated. Set `WS_CORS_ORIGINS` the same way (or it falls back to `CORS_ORIGINS` in code for Socket.IO).
  - **Database URLs still use `localhost`:** Inside Docker, use hostnames like `postgres-auth`, `postgres-users`, … and port `5432`, not `localhost:5433`. Must match `POSTGRES_PASSWORD` in the URL and in Compose.
  - **LiveKit restarting:** Ensure `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` are set in `.env.production`. Use an updated `docker-compose.prod.yml` where the LiveKit config is generated with a proper multiline shell script (older `>` YAML folded the heredoc and broke LiveKit).
  - **`Cannot find module '/app/dist/apps/.../main'`:** Nest compiles to `dist/apps/<name>/src/main.js`. Compose should use `node dist/apps/<name>/src/main`. If logs still show `.../main` without `/src/`, your **`docker-compose.prod.yml` on the server is outdated** (Compose `command` overrides the image `CMD` — rebuilding the image alone does not fix a stale compose file). Fix: `git pull` in `rwptms/` **or** copy the updated compose from your repo, then `docker compose ... up -d --force-recreate gateway`. Alternatively, pull the latest `Dockerfile`: the build adds `dist/apps/<name>/main.js` → `src/main.js` symlinks so the old `.../main` command works after `docker compose ... build --no-cache`.
- **`ERR_PNPM_OUTDATED_LOCKFILE` / `pnpm-lock.yaml is not up to date with package.json` during `docker compose build`:** The server must have the **same** `pnpm-lock.yaml` as `package.json` (both are copied into the image; `pnpm install --frozen-lockfile` refuses a mismatch). Fix: `git pull` so you get the latest `pnpm-lock.yaml`, or copy both files from your dev machine together. Do **not** deploy only `package.json`. To verify before building: `grep -A1 '^      dotenv:' pnpm-lock.yaml` should list `dotenv` under `importers: .: dependencies`. If you develop on the server, run `pnpm install` in `rwptms/` once to refresh the lockfile, then rebuild.
- **`failed to resolve reference ... minio/minio:... not found`:** The image tag must exist on [Docker Hub `minio/minio` tags](https://hub.docker.com/r/minio/minio/tags). Set `MINIO_IMAGE` in `.env.production` to a valid `RELEASE.*` tag (the repo default is pinned in `docker-compose.prod.yml`), then run `docker compose pull` and `up` again.
- Browser blocked by CORS: verify `CORS_ORIGINS` and `WS_CORS_ORIGINS`.
- Wrong links in emails: verify `PUBLIC_APP_URL`, `RESET_PASSWORD_BASE_URL`, and `GATEWAY_URL`.
- Password reset emails point to localhost: `RESET_PASSWORD_BASE_URL` is missing or wrong.
- Socket.IO connection fails behind TLS: verify the `ws.example.com` Nginx block and `RWPTMS_WS_URL`.
- LiveKit connects but no media: check `ufw`, cloud firewall rules, and the UDP range.
- Invite/task emails use the wrong hostname: verify `PUBLIC_APP_URL`.
