#!/usr/bin/env bash

set -euo pipefail

# Migrations use `bash ./scripts/typeorm-cli.sh` → ts-node with emitDecoratorMetadata (see tsconfig.typeorm.json).

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

default_services=(
  auth-svc
  user-svc
  project-svc
  task-svc
  time-svc
  agent-svc
  screenshot-svc
  report-svc
  notif-svc
  admin-svc
  comm-svc
  notion-svc
  meeting-svc
  collab-svc
  billing-svc
  platform-svc
  support-svc
  compliance-svc
)

# Optional: comma-separated subset, e.g. MIGRATION_SERVICES=auth-svc,agent-svc ./scripts/run-all-migrations.sh
if [[ -n "${MIGRATION_SERVICES:-}" ]]; then
  IFS=',' read -r -a services <<< "${MIGRATION_SERVICES// /}"
else
  services=("${default_services[@]}")
fi

ts() { date +"%Y-%m-%dT%H:%M:%S%z"; }

echo "Starting migrations for ${#services[@]} service(s) at $(ts)"

for service in "${services[@]}"; do
  t0=$(date +%s)
  echo ">>> [${service}] start $(ts)"
  pnpm "migration:run:${service}"
  t1=$(date +%s)
  echo "<<< [${service}] done in $((t1 - t0))s"
done

echo "All migrations completed at $(ts)."
