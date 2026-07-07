# Backup & Disaster Recovery

## Targets

| Metric | Target |
|--------|--------|
| **RPO** | 24 hours (nightly backups) |
| **RTO** | 4 hours (documented restore + validation) |

## Nightly backups

```bash
export POSTGRES_USER=rwptms
export MINIO_ALIAS=prod-minio   # optional: mc alias for upload
./scripts/backup-all-databases.sh
./scripts/backup-minio-data.sh
```

Artifacts:

- Local: `backups/{YYYY-MM-DD}/*.dump`
- MinIO: `rwptms-backups/{YYYY-MM-DD}/` and `rwptms-backups/minio-data/{YYYY-MM-DD}/`

Enable **versioning** on the `rwptms-backups` bucket in production MinIO.

## Host cron (example)

```cron
0 2 * * * cd /opt/rwptms && MINIO_ALIAS=prod-minio ./scripts/backup-all-databases.sh && ./scripts/backup-minio-data.sh
```

Optional `backup-cron` service: add to `docker-compose.prod.yml` with `profiles: ["ops"]`.

## Restore procedure

1. Stop affected microservices (`docker compose stop gateway …`).
2. Restore Postgres: `pg_restore -Fc -d rwptms_<svc> <dump>`.
3. Restore MinIO prefix from `rwptms-backups/minio-data/{date}/` if screenshots/exports needed.
4. Run migrations if restoring to empty volume: `pnpm migrate:all`.
5. Start stack and smoke-test login + manager dashboard.

## Quarterly DR drill

```bash
./scripts/restore-dr-test.sh backups/2026-07-02/rwptms_auth.dump
```

Record date, operator, and outcome in your ops log.
