# RWPTMS Backend

RWPTMS is a NestJS monorepo that runs the backend for the Remote Workforce Productivity & Task Management System. It includes:

- `gateway` as the public HTTP API
- `ws-gateway` for Socket.IO real-time events
- domain microservices for auth, users, projects, tasks, time, agent, screenshots, reports, notifications, admin, and communication
- NATS for service-to-service messaging
- Redis for caching, queueing, and token/session support
- Postgres databases split per service
- MinIO/S3 for object storage
- LiveKit for voice and video

## Local development

1. Install dependencies:

```bash
pnpm install
```

2. Copy the local env template:

```bash
cp .env.example .env
```

3. Start local infrastructure:

```bash
docker compose up -d
```

4. Start all Nest services in watch mode:

```bash
pnpm start:all
```

Useful commands:

```bash
pnpm build
pnpm test
pnpm lint
pnpm migrate:all
```

## Production deployment

Production deployment for a single Ubuntu server is documented here:

- `docs/deployment/ubuntu-production.md`

Production assets included in this repo:

- `.env.production.example`
- `docker-compose.prod.yml`
- `Dockerfile`
- `deploy/nginx/rwptms.conf.example`

Helpful production commands:

```bash
pnpm docker:prod:up
pnpm docker:prod:migrate
pnpm docker:prod:logs
pnpm docker:prod:down
```

## Environment files

- `.env.example` is for local development.
- `.env.production.example` is for the single-server Docker Compose production setup.

The production setup removes hardcoded public URLs from email links and runtime behavior. Set these carefully:

- `PUBLIC_APP_URL`
- `RESET_PASSWORD_BASE_URL`
- `GATEWAY_URL`
- `RWPTMS_WS_URL`
- `LIVEKIT_WS_URL`
- `CORS_ORIGINS`
- `WS_CORS_ORIGINS`

## Notes

- The production Compose file binds gateway and websocket ports to `127.0.0.1`, so you should place Nginx or another reverse proxy in front of them.
- LiveKit still needs its UDP media ports exposed publicly.
- The `comm-svc` now exposes HTTP for the LiveKit webhook while still joining NATS as a microservice.
