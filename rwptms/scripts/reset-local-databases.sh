#!/usr/bin/env bash
# Wipe all local Postgres data (Docker volumes) and re-run migrations.
# Use for a clean SaaS dev start — all users, orgs, tenants, auth accounts removed.
#
# Usage (from rwptms/):
#   ./scripts/reset-local-databases.sh
#   ./scripts/reset-local-databases.sh --with-minio   # also wipe MinIO uploads
#   ./scripts/reset-local-databases.sh --seed-operator  # create platform admin after migrate
#
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "NOTE: Stop running microservices (gateway, auth-svc, user-svc, etc.) before reset to avoid race conditions."

WITH_MINIO=false
SEED_OPERATOR=false
for arg in "$@"; do
  case "$arg" in
    --with-minio) WITH_MINIO=true ;;
    --seed-operator) SEED_OPERATOR=true ;;
    -h|--help)
      echo "Usage: $0 [--with-minio] [--seed-operator]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      exit 1
      ;;
  esac
done

POSTGRES_SERVICES=(
  postgres-auth
  postgres-users
  postgres-projects
  postgres-tasks
  postgres-time
  postgres-agent
  postgres-screenshots
  postgres-reports
  postgres-notif
  postgres-admin
  postgres-comm
  postgres-notion
  postgres-meeting
  postgres-billing
  postgres-platform
)

echo "==> Stopping Postgres containers..."
docker compose stop "${POSTGRES_SERVICES[@]}"
docker compose rm -f "${POSTGRES_SERVICES[@]}" >/dev/null

echo "==> Removing Postgres volumes (all user/org/tenant data)..."
VOLS_TO_RM=()
while IFS= read -r vol; do
  [[ -n "$vol" ]] && VOLS_TO_RM+=("$vol")
done < <(docker volume ls -q | grep -E '^rwptms_postgres_' || true)
if [[ ${#VOLS_TO_RM[@]} -eq 0 ]]; then
  echo "    (no rwptms_postgres_* volumes found)"
else
  docker volume rm -f "${VOLS_TO_RM[@]}"
fi

if [[ "$WITH_MINIO" == true ]]; then
  echo "==> Stopping MinIO and wiping upload storage..."
  docker compose stop minio || true
  docker volume rm -f rwptms_minio_data 2>/dev/null || docker volume rm -f minio_data 2>/dev/null || true
  docker compose up -d minio
fi

echo "==> Starting fresh Postgres containers..."
docker compose up -d "${POSTGRES_SERVICES[@]}"

echo "==> Waiting for Postgres to accept connections..."
for svc in "${POSTGRES_SERVICES[@]}"; do
  for _ in $(seq 1 30); do
    if docker compose exec -T "$svc" pg_isready -U "${POSTGRES_USER:-rwptms}" -q 2>/dev/null; then
      echo "    $svc ready"
      break
    fi
    sleep 1
  done
done

echo "==> Flushing Redis (sessions / cache)..."
docker compose exec -T redis redis-cli FLUSHALL >/dev/null 2>&1 || true

# Some services only have incremental migrations; base tables come from entity sync in dev.
SCHEMA_SYNC_SERVICES=(user-svc project-svc time-svc)
echo "==> Syncing base schemas from entities (${SCHEMA_SYNC_SERVICES[*]})..."
for svc in "${SCHEMA_SYNC_SERVICES[@]}"; do
  echo "    $svc"
  bash ./scripts/typeorm-cli.sh schema:sync -d "apps/${svc}/src/database/typeorm.config.ts" >/dev/null
done

echo "==> Running all migrations..."
pnpm migrate:all

if [[ "$SEED_OPERATOR" == true ]]; then
  OP_EMAIL="${PLATFORM_OPERATOR_EMAIL:-admin@taskio.digital}"
  OP_PASSWORD="${PLATFORM_OPERATOR_PASSWORD:-TaskioAdmin123!}"
  echo "==> Creating platform operator: $OP_EMAIL"
  pnpm platform:operator:create \
    --email "$OP_EMAIL" \
    --firstName Platform \
    --lastName Admin \
    --password "$OP_PASSWORD"
  echo "    Login at admin portal with: $OP_EMAIL / (password from PLATFORM_OPERATOR_PASSWORD or default TaskioAdmin123!)"
fi

echo ""
echo "Done — databases are empty with schema applied."
echo "Next steps:"
echo "  1. Restart microservices (auth, user, platform, billing, gateway)"
echo "  2. Create platform operator: pnpm platform:operator:create --email admin@taskio.digital --firstName Admin --lastName User --password 'YourSecurePass12!'"
echo "  3. Start billing-svc once to seed plans/features (or POST /v1/platform/plans after login)"
echo "  Or re-run with: ./scripts/reset-local-databases.sh --seed-operator"
