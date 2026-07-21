# Meeting + Collab — Production handoff (DevOps)

Full checklist (env, Compose commands, Nginx, K8s values, smoke tests):

→ **[docs/deployment/meeting-collab-production-checklist.md](./rwptms/docs/deployment/meeting-collab-production-checklist.md)**

## Quick deploy

```bash
cd rwptms
# fill .env.production from checklist §2
docker compose --env-file .env.production -f docker-compose.prod.yml build
docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
  postgres-meeting postgres-collab redis nats minio livekit livekit-egress
docker compose --profile ops --env-file .env.production -f docker-compose.prod.yml \
  run --rm migrations
docker compose --env-file .env.production -f docker-compose.prod.yml up -d \
  meeting-svc collab-svc gateway
```

## Must not miss

| Item | Value |
|------|--------|
| `DATABASE_SYNC` | **never** `true` in prod |
| `COLLAB_TOKEN_SECRET` | same on meeting + collab |
| `COLLAB_WS_URL` | **public** HTTPS URL → Nginx → `:3025` `/collab` |
| `LIVEKIT_WS_URL` | **public** `wss://…` |
| `LIVEKIT_EGRESS_WS_URL` | **internal** `ws://livekit:7880` |
| `livekit-egress` | official entrypoint + `SYS_ADMIN` |
| Migrations | wait for `postgres-meeting` **and** `postgres-collab` |
| K8s `collab-svc` | **replicas = 1** until Redis Socket.IO adapter |

## Compose hardening in this release

- Migrations `depends_on` includes `postgres-collab`
- `meeting-svc` publishes `127.0.0.1:3014`
- `collab-svc` publishes `127.0.0.1:3025`
- `livekit-egress` uses official entrypoint + `SYS_ADMIN` (fixes PulseAudio / aborted egress)
