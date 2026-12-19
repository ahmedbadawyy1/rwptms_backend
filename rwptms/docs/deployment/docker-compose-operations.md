# Docker Compose — Operations Guide

## Architecture Overview

The backend is a **NestJS monorepo** compiled into a single Docker image (`rwptms-backend`). Each microservice is a separate container running a different entry point from the same image.

```
┌─────────────────────────────────────────────────────────────────┐
│  Nginx (host)  ─── TLS termination + reverse proxy             │
│    api.*.taskio.digital  → 127.0.0.1:3000  (gateway)           │
│    ws.*.taskio.digital   → 127.0.0.1:3011/3013 (ws-gateway×2) │
│    rtc.*.taskio.digital  → 127.0.0.1:7880  (livekit)           │
│    portal/admin/portfolio → Vite preview servers               │
└─────────────────────────────────────────────────────────────────┘

Docker network: rwptms_prod_network
┌──────────────────────────────────────────────────────┐
│  gateway :3000          ws-gateway-1 :3011           │
│  ws-gateway-2 :3013     billing-svc :3020            │
│  auth-svc  user-svc  project-svc  task-svc           │
│  time-svc  agent-svc  screenshot-svc  report-svc     │
│  notif-svc  admin-svc  comm-svc  notion-svc          │
│  meeting-svc  platform-svc  support-svc              │
│  compliance-svc  livekit :7880                       │
├──────────────────────────────────────────────────────┤
│  postgres-auth   postgres-users   postgres-projects  │
│  postgres-tasks  postgres-time    postgres-agent     │
│  postgres-screenshots  postgres-reports              │
│  postgres-notif  postgres-admin   postgres-comm      │
│  postgres-notion postgres-meeting postgres-billing   │
│  postgres-platform postgres-support postgres-compliance│
│  redis :6379    nats :4222    minio :9000            │
│  meilisearch :7700                                   │
└──────────────────────────────────────────────────────┘
```

### Key design decisions

| Decision | Reason |
|----------|--------|
| One image, many containers | Single build step; services differ only by `command` |
| One Postgres per service | Full data isolation; each service owns its schema |
| NATS JetStream | Async inter-service messaging |
| Redis | JWT revocation, Socket.IO adapter, caching, rate limiting |
| ws-gateway ×2 with ip_hash | Socket.IO sticky sessions; instances share Redis adapter |
| `./secrets` volume | JWT PEM keys injected at `/run/secrets` without embedding in image |

---

## Deploying on a New Server

### 1. Prerequisites

```bash
# Docker + Compose v2
curl -fsSL https://get.docker.com | sh
docker compose version   # must be >= 2.20

# Nginx
apt install nginx

# Certbot
apt install certbot python3-certbot-nginx
```

### 2. Clone and configure

```bash
git clone <repo> ~/rwptms_backend/rwptms
cd ~/rwptms_backend/rwptms

# Copy example and fill in real values
cp .env.example .env.production
nano .env.production
```

**Critical values to change in `.env.production`:**

| Variable | What to set |
|----------|-------------|
| `POSTGRES_PASSWORD` | Strong random password |
| `JWT_ACCESS_SECRET` | Path stays `/run/secrets/jwt-access-private.pem` |
| `JWT_PUBLIC_KEY` | Path stays `/run/secrets/jwt-access-public.pem` |
| `MFA_ENCRYPTION_KEY` | 64-char hex secret (`openssl rand -hex 32`) |
| `STRIPE_SECRET_KEY` | Test (`sk_test_…`) or live key — enables Checkout |
| `STRIPE_PUBLISHABLE_KEY` | Matching publishable key |
| `STRIPE_WEBHOOK_SECRET` | From Dashboard webhook or `stripe listen` (`whsec_…`) |
| `PUBLIC_APP_URL` | Portal origin for Checkout success/cancel redirects |
| `BILLING_HTTP_PORT` | billing-svc webhook HTTP port (default `3020`) |
| `MEILI_MASTER_KEY` | `openssl rand -hex 32` |
| `SCREENSHOT_SIGNING_KEY` | `openssl rand -hex 32` |
| `SMTP_PASS` | Gmail app password |
| `PUBLIC_APP_URL` | `https://portal.yourdomain.com` |
| `RESET_PASSWORD_BASE_URL` | Same as above |
| `CORS_ORIGINS` | `https://portal.yourdomain.com,https://admin.yourdomain.com,...` |
| `WS_CORS_ORIGINS` | `https://portal.yourdomain.com,https://admin.yourdomain.com,...` |
| `LIVEKIT_API_KEY` | Generate with `openssl rand -hex 16` |
| `LIVEKIT_API_SECRET` | Generate with `openssl rand -hex 32` |

### 3. Generate JWT keys

```bash
mkdir -p secrets
openssl genrsa -out secrets/jwt-access-private.pem 4096
openssl rsa -in secrets/jwt-access-private.pem -pubout -out secrets/jwt-access-public.pem
chmod 600 secrets/jwt-access-private.pem
```

### 4. TLS certificates

```bash
# Point DNS A records to this server first, then:
certbot --nginx -d api.yourdomain.com -d ws.yourdomain.com \
  -d portal.yourdomain.com -d admin.yourdomain.com \
  -d portfolio.yourdomain.com -d rtc.yourdomain.com
```

### 5. Nginx config

```bash
cp deploy/nginx/nginx.conf /etc/nginx/sites-available/rwptms
# Replace all *.staging.taskio.digital with your actual domains
sed -i 's/staging\.taskio\.digital/yourdomain.com/g' /etc/nginx/sites-available/rwptms
ln -s /etc/nginx/sites-available/rwptms /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
```

### 6. First-time database bootstrap

**Fresh server — no existing data:**

```bash
# Start all infrastructure containers
docker compose --env-file .env.production -f docker-compose.prod.yml up -d

# Step 1: create tables from entities (safe only on empty databases)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations pnpm schema:sync:all

# Step 2: record all ALTER TABLE migrations as applied
# (schema:sync already created the final schema, so ALTERs are skipped via IF NOT EXISTS)
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations
```

**Server with existing data (upgrade/re-deploy):**

```bash
# Just run pending migrations — no schema:sync
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations
```

### 7. Create the first platform admin

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml \
  exec gateway \
  node -e "
    const { execSync } = require('child_process');
    execSync('pnpm platform:operator:create --email admin@yourdomain.com --firstName Admin --lastName User --role platform_admin --password \"YourPassword\"', { stdio: 'inherit' });
  "
```

Or directly from the repo directory (if Node/pnpm is installed on the host):
```bash
pnpm platform:operator:create \
  --email admin@yourdomain.com \
  --firstName Admin \
  --lastName User \
  --role platform_admin \
  --password 'YourPassword'
```

### 8. Verify everything is healthy

```bash
# All containers running
docker compose -f docker-compose.prod.yml ps

# Gateway health
curl -s https://api.yourdomain.com/health

# Check specific env vars were loaded
docker compose -f docker-compose.prod.yml exec gateway printenv CORS_ORIGINS
docker compose -f docker-compose.prod.yml exec ws-gateway-1 printenv WS_CORS_ORIGINS
```

---

## Common Operations

### Deploy a new image build

```bash
cd ~/rwptms_backend/rwptms
git pull
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
# Then run any pending migrations
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml run --rm migrations
```

### Restart specific services after env change

> `restart` does NOT reload `env_file`. Use `up -d` to recreate containers.

```bash
docker compose --env-file .env.production -f docker-compose.prod.yml up -d gateway ws-gateway-1 ws-gateway-2
```

### View logs

```bash
# All services
docker compose -f docker-compose.prod.yml logs -f

# Single service
docker compose -f docker-compose.prod.yml logs -f gateway
```

### Run a single service migration

```bash
MIGRATION_SERVICES=platform-svc \
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations
```

### Env file duplicate trap

Docker Compose uses the **first occurrence** of a duplicate variable in `env_file`. If you add a variable that already exists earlier in the file, the old value wins. Always update in place; never append duplicates.

---

## Migrating to Kubernetes

### What changes

| Concern | Docker Compose | Kubernetes |
|---------|---------------|------------|
| **Env vars** | `env_file: .env.production` | `Secret` + `ConfigMap` mounted as env; never store secrets in ConfigMaps |
| **JWT keys** | `./secrets` bind-mount | `Secret` of type `Opaque`; mount as volume at `/run/secrets/` |
| **Image** | Built locally with `--build` | Push to a registry (ECR/GCR/GHCR); reference by digest |
| **Migrations** | `docker compose run --rm migrations` | `Job` with `initContainer` pattern or a standalone migration `Job` |
| **Schema sync** | One-time `run --rm migrations pnpm schema:sync:all` | Run as a `Job` before the first deploy; never run again |
| **ws-gateway sticky sessions** | Nginx `ip_hash` on two fixed ports | `Service` with `sessionAffinity: ClientIP` or NGINX Ingress `nginx.ingress.kubernetes.io/affinity: cookie` |
| **NATS** | Single container | NATS Helm chart with JetStream persistence (`nats-nats`) |
| **Redis** | Single container | Redis Helm chart or managed service (ElastiCache, Memorystore) |
| **Postgres** | 17 separate containers | 17 separate `StatefulSet`s or managed DBs (RDS, Cloud SQL); one PVC per DB |
| **Health checks** | `healthcheck:` in compose | `livenessProbe` / `readinessProbe` on `/health` |
| **Scaling** | Manual `ws-gateway-2` duplicate | `Deployment` with `replicas: 2`; HPA for auto-scaling |
| **Logging** | Docker log driver → file | Stdout → Fluentd/Loki sidecar or node log agent |

### Images and microservices — no separate Dockerfiles needed

The single-image pattern from Docker Compose works identically in Kubernetes. Every microservice uses the **same image** with a different `command` override — just like `docker-compose.prod.yml` does today.

**Docker Compose today:**
```yaml
gateway:
  image: rwptms-backend:local
  command: ["node", "dist/apps/gateway/src/main"]

auth-svc:
  image: rwptms-backend:local
  command: ["node", "dist/apps/auth-svc/src/main"]
```

**Kubernetes equivalent (same pattern, different YAML):**
```yaml
# gateway-deployment.yaml
apiVersion: apps/v1
kind: Deployment
metadata:
  name: gateway
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: gateway
          image: ghcr.io/your-org/rwptms-backend:abc123  # same image
          command: ["node", "dist/apps/gateway/src/main"] # different entry point
          envFrom:
            - secretRef:
                name: rwptms-env
---
# auth-svc-deployment.yaml — exact same image, different command
apiVersion: apps/v1
kind: Deployment
metadata:
  name: auth-svc
spec:
  replicas: 1
  template:
    spec:
      containers:
        - name: auth-svc
          image: ghcr.io/your-org/rwptms-backend:abc123
          command: ["node", "dist/apps/auth-svc/src/main"]
          envFrom:
            - secretRef:
                name: rwptms-env
```

**Build and push workflow:**
```bash
# Build once, push once, reference everywhere by the same tag/digest
docker build -t ghcr.io/your-org/rwptms-backend:$(git rev-parse --short HEAD) .
docker push ghcr.io/your-org/rwptms-backend:$(git rev-parse --short HEAD)
```

| | Docker Compose | Kubernetes |
|---|---|---|
| **Image count** | 1 | 1 (same) |
| **Dockerfile count** | 1 | 1 (same) |
| **How services differ** | `command:` in compose YAML | `command:` in Deployment spec |
| **Where image lives** | Local Docker daemon | Container registry (GHCR, ECR, GCR) |
| **Deploy a single service** | `up -d gateway` | `kubectl rollout restart deployment/gateway` |
| **Scale a service** | Add `ws-gateway-3` block manually | `kubectl scale deployment/ws-gateway --replicas=3` |

The only things that change are **where the image is stored** (registry instead of local daemon) and **how configuration is passed** (K8s Secrets/ConfigMaps instead of `env_file`). The Dockerfile and image itself stay exactly as-is.

---

### Migration Job pattern

```yaml
# Run once before first deploy, then delete
apiVersion: batch/v1
kind: Job
metadata:
  name: rwptms-migrations
spec:
  template:
    spec:
      restartPolicy: Never
      containers:
        - name: migrations
          image: <registry>/rwptms-backend:<tag>
          command: ["pnpm", "migrate:all"]
          envFrom:
            - secretRef:
                name: rwptms-env
          volumeMounts:
            - name: jwt-secrets
              mountPath: /run/secrets
              readOnly: true
      volumes:
        - name: jwt-secrets
          secret:
            secretName: rwptms-jwt-keys
```

### Socket.IO sticky sessions in Kubernetes

```yaml
# NGINX Ingress for ws-gateway
annotations:
  nginx.ingress.kubernetes.io/affinity: "cookie"
  nginx.ingress.kubernetes.io/session-cookie-name: "io"
  nginx.ingress.kubernetes.io/session-cookie-path: "/"
```

### Checklist before cutting over to K8s

- [ ] All secrets moved to K8s `Secret` objects (not ConfigMaps)
- [ ] JWT PEM files in a `Secret` volume at `/run/secrets/`
- [ ] All 17 Postgres `StatefulSet`s have persistent `PersistentVolumeClaim`s
- [ ] `schema:sync:all` Job run once on first deploy only
- [ ] Migration `Job` runs before app `Deployment` rollout (use `initContainer` or ArgoCD sync hook)
- [ ] ws-gateway `Deployment` has `replicas: 2` with cookie-affinity ingress
- [ ] LiveKit UDP port range (50000–60000) exposed via `hostNetwork: true` or `LoadBalancer` with UDP
- [ ] NATS JetStream data persisted (not ephemeral `emptyDir`)
- [ ] `GATEWAY_URL` updated from `http://gateway:3000` to the in-cluster service DNS name
- [ ] Liveness probe on `/health` for all backend `Deployment`s
- [ ] `backup-cron` replaced with a K8s `CronJob`
