# Installation Guide

## Document Information

| Field | Value |
|-------|-------|
| **System** | RWPTMS / Taskio Backend |
| **Version** | `0.0.1` |
| **Document Version** | 1.0 |
| **Date** | 13 July 2026 |
| **Scope** | Local development and single-server Docker production |

This guide documents installation of the **backend monorepo**. Customer and platform SPA applications are separate frontends and are not built from this repository’s current tree.

---

## 1. Prerequisites

| Requirement | Notes |
|-------------|-------|
| Node.js | Compatible with NestJS 11 / pnpm workspace (exact Node version: **Requires Developer Confirmation** — use team `.nvmrc` if present) |
| pnpm | `packageManager`: `pnpm@9.0.0` |
| Docker & Docker Compose | Local Postgres, Redis, NATS, MinIO, etc. |
| Git | Source checkout |
| OpenSSL / PEM keys | JWT asymmetric keys under `secrets/` for local |

Optional for full feature parity:

- Stripe test keys
- LiveKit server (compose includes or references LiveKit)
- SMTP credentials (or MailHog in dev)
- Meilisearch (production compose)

---

## 2. Repository Layout Relevant to Install

```
rwptms/
├── apps/                    # Nest services
├── libs/shared/
├── docker-compose.yml       # Local infra
├── docker-compose.prod.yml  # Production stack
├── .env.example
├── .env.production.example
├── Dockerfile
├── deploy/nginx/rwptms.conf.example
└── scripts/                 # migrate:all, ops helpers
```

---

## 3. Local Development Installation

### 3.1 Install dependencies

```bash
cd rwptms
pnpm install
```

`postinstall` runs `scripts/ensure-shared-dist.js`.

### 3.2 Environment file

```bash
cp .env.example .env
```

Edit `.env` before starting services. Critical groups:

| Group | Variables (examples) |
|-------|----------------------|
| Public URLs | `PUBLIC_APP_URL`, `RESET_PASSWORD_BASE_URL`, `GATEWAY_URL` |
| Gateway | `GATEWAY_PORT`, `CORS_ORIGINS` |
| Realtime | `RWPTMS_WS_URL`, `WS_PORT`, `WS_CORS_ORIGINS` |
| Messaging | `NATS_URL` |
| Cache | `REDIS_URL` |
| JWT / MFA | `JWT_ACCESS_SECRET`, `JWT_PUBLIC_KEY`, `MFA_ENCRYPTION_KEY` |
| Databases | `AUTH_DB_URL`, `USERS_DB_URL`, `PROJECTS_DB_URL`, … (one per service) |
| Stripe | `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET` |
| LiveKit | `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_WS_URL`, `LIVEKIT_HTTP_URL` |
| Object storage | `MINIO_*` / `S3_*`, `SCREENSHOT_SIGNING_KEY` |
| Mail | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` |
| SaaS | `DEPLOYMENT_MODE`, `BILLING_TRIAL_DAYS` (`0` = charge Team/Business immediately), `ROOT_DOMAIN`, `PUBLIC_APP_URL` |

**Do not commit** real secrets. `DATABASE_SYNC=true` is discouraged except for disposable local experiments; prefer migrations.

### 3.3 Start infrastructure

```bash
docker compose up -d
```

This starts PostgreSQL instances (per-service ports as in `.env.example`), Redis, NATS, MinIO, and related local dependencies defined in compose.

### 3.4 Run migrations

```bash
pnpm migrate:all
```

Individual service migrations:

```bash
pnpm migration:run:auth-svc
pnpm migration:run:user-svc
# … see package.json for all services
```

### 3.5 Start Nest services

```bash
pnpm start:all
```

Useful commands:

```bash
pnpm build
pnpm test
pnpm lint
```

### 3.6 Verify

| Check | Expected |
|-------|----------|
| Gateway HTTP | `http://localhost:3000` (default) |
| Swagger | `http://localhost:3000/api/docs` |
| WS gateway | `http://localhost:3011` (default `WS_PORT`) |

---

## 4. Production Deployment (single Ubuntu server)

Authoritative ops document: `docs/deployment/ubuntu-production.md`.

### 4.1 Assets in repo

| Asset | Purpose |
|-------|---------|
| `.env.production.example` | Production env template |
| `docker-compose.prod.yml` | Production services |
| `Dockerfile` | Application image |
| `deploy/nginx/rwptms.conf.example` | Reverse proxy |

### 4.2 Environment (production)

```bash
cp .env.production.example .env.production
```

Set carefully (no hardcoded public URLs in runtime):

- `PUBLIC_APP_URL`
- `RESET_PASSWORD_BASE_URL`
- `GATEWAY_URL`
- `RWPTMS_WS_URL`
- `LIVEKIT_WS_URL`
- `CORS_ORIGINS` / `WS_CORS_ORIGINS`
- `ROOT_DOMAIN` (enables wildcard CORS for `https://<slug>.ROOT_DOMAIN`)

### 4.3 Compose commands

```bash
pnpm docker:prod:up
pnpm docker:prod:migrate
pnpm docker:prod:logs
pnpm docker:prod:down
```

### 4.4 Networking notes

- Production compose binds gateway and websocket ports to `127.0.0.1` — place Nginx (or another reverse proxy) in front.
- LiveKit UDP media ports must be reachable publicly.
- `comm-svc` exposes HTTP for LiveKit webhooks while also joining NATS.

```mermaid
flowchart LR
  Internet --> Nginx
  Nginx --> GW[gateway 127.0.0.1]
  Nginx --> WS[ws-gateway 127.0.0.1]
  Internet --> LK[LiveKit UDP/TCP]
  GW --> NATS
  WS --> NATS
```

---

## 5. Platform Operator Bootstrap

After platform-svc DB is migrated:

```bash
pnpm platform:operator:create \
  --email admin@taskio.digital \
  --role platform_admin \
  --password '...'
```

See [ADMIN_GUIDE.md](./ADMIN_GUIDE.md).

---

## 6. Frontend Client Configuration (reference)

Customer portal env (from handoffs; SPA not in this repo):

| Variable | Purpose |
|----------|---------|
| `VITE_API_BASE_URL` | Gateway root including `/v1` |
| `VITE_RWPTMS_WS_URL` | Socket.IO URL |
| `VITE_PUBLIC_APP_URL` | Public app URL |
| `VITE_LIVEKIT_WS_URL` | Optional LiveKit override |

Platform portal:

| Variable | Purpose |
|----------|---------|
| `VITE_PLATFORM_API_BASE_URL` | `…/v1/platform` |

---

## 7. Build Configuration

| Command | Purpose |
|---------|---------|
| `pnpm build` | Build shared lib + Nest apps + link shared |
| `nest-cli.json` | Registers all applications |

---

## 8. Post-Install Checklist

1. All service databases migrated
2. JWT key files present and readable
3. `MFA_ENCRYPTION_KEY` set (32-byte hex / 64 chars as documented)
4. MinIO/S3 bucket exists (`MINIO_BUCKET` / `S3_BUCKET`)
5. Stripe webhook endpoint configured for billing events (`POST` on billing-svc `/webhooks/stripe`, port `3020`). Local: `stripe listen --forward-to localhost:3020/webhooks/stripe`. Publish plan prices with `node scripts/publish-plans-to-stripe.js` after keys are set.
6. SMTP delivers invite and reset emails
7. CORS origins include login portal and tenant hosts
8. Swagger reachable only as appropriate for the environment (restrict in production if required)

---

## 9. Related Documents

- `README.md`
- `docs/deployment/ubuntu-production.md`
- `docs/BACKEND_ARCHITECTURE.md`
- [USER_GUIDE.md](./USER_GUIDE.md)
- [TROUBLESHOOTING.md](./TROUBLESHOOTING.md)
