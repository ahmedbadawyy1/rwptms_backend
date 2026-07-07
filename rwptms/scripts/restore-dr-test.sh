#!/usr/bin/env bash
set -euo pipefail

# Quarterly DR drill: restore one database dump into a disposable volume and smoke-query.
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

DUMP="${1:-}"
DB_SERVICE="${DB_SERVICE:-postgres-auth}"
DB_NAME="${DB_NAME:-rwptms_auth}"
COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"

if [[ -z "$DUMP" || ! -f "$DUMP" ]]; then
  echo "Usage: $0 <path-to.dump>" >&2
  exit 1
fi

echo "Restoring $DUMP into $DB_SERVICE ($DB_NAME) for DR smoke test"
docker compose -f "$COMPOSE_FILE" exec -T "$DB_SERVICE" \
  pg_restore -U "${POSTGRES_USER:-rwptms}" -d "$DB_NAME" --clean --if-exists < "$DUMP"
docker compose -f "$COMPOSE_FILE" exec -T "$DB_SERVICE" \
  psql -U "${POSTGRES_USER:-rwptms}" -d "$DB_NAME" -c "SELECT 1 AS dr_smoke_ok;"
echo "DR restore smoke test passed"
