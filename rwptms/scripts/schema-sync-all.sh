#!/usr/bin/env bash
# One-time bootstrap: create tables from entities in every service DB (no migration files required).
# Uses TypeORM schema:sync — only safe on empty/dev databases; prefer generated migrations for production evolution.
set -euo pipefail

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
)

if [[ -n "${SCHEMA_SYNC_SERVICES:-}" ]]; then
  IFS=',' read -r -a services <<< "${SCHEMA_SYNC_SERVICES// /}"
else
  services=("${default_services[@]}")
fi

ts() { date +"%Y-%m-%dT%H:%M:%S%z"; }

echo "schema:sync for ${#services[@]} service(s) at $(ts) (set SCHEMA_SYNC_SERVICES=svc1,svc2 to limit)"

for service in "${services[@]}"; do
  t0=$(date +%s)
  echo ">>> [${service}] schema:sync start $(ts)"
  bash ./scripts/typeorm-cli.sh schema:sync -d "apps/${service}/src/database/typeorm.config.ts"
  t1=$(date +%s)
  echo "<<< [${service}] done in $((t1 - t0))s"
done

echo "All schema:sync steps completed at $(ts)."
