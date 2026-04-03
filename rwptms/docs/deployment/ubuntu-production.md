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

Important values:

- `PUBLIC_APP_URL`: frontend URL used in invite/task emails.
- `RESET_PASSWORD_BASE_URL`: password reset page URL.
- `GATEWAY_URL`: public backend API URL.
- `RWPTMS_WS_URL`: public Socket.IO URL.
- `LIVEKIT_WS_URL`: public LiveKit signaling URL.
- `CORS_ORIGINS` and `WS_CORS_ORIGINS`: allowed browser origins.
- All `*_DB_URL` values: already wired for the local production Compose stack.
- `SCREENSHOT_SIGNING_KEY`, `MFA_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`, `MINIO_SECRET_KEY`, `LIVEKIT_API_SECRET`, `SMTP_PASS`: replace with strong secrets.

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

- Browser blocked by CORS: verify `CORS_ORIGINS` and `WS_CORS_ORIGINS`.
- Wrong links in emails: verify `PUBLIC_APP_URL`, `RESET_PASSWORD_BASE_URL`, and `GATEWAY_URL`.
- Password reset emails point to localhost: `RESET_PASSWORD_BASE_URL` is missing or wrong.
- Socket.IO connection fails behind TLS: verify the `ws.example.com` Nginx block and `RWPTMS_WS_URL`.
- LiveKit connects but no media: check `ufw`, cloud firewall rules, and the UDP range.
- Invite/task emails use the wrong hostname: verify `PUBLIC_APP_URL`.
