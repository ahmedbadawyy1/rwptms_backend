#!/usr/bin/env bash

set -euo pipefail

# Faster TypeORM CLI via ts-node (skips full typecheck during migration runs)
export TS_NODE_TRANSPILE_ONLY=1

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

services=(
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
)

for service in "${services[@]}"; do
  echo "Running migrations for ${service}..."
  pnpm "migration:run:${service}"
done

echo "All migrations completed."
