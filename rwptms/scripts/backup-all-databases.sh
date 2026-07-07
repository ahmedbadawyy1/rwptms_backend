#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
DATE_TAG="${DATE_TAG:-$(date +%Y-%m-%d)}"
BACKUP_DIR="${BACKUP_DIR:-$ROOT/backups/$DATE_TAG}"
mkdir -p "$BACKUP_DIR"

DATABASES=(
  "postgres-auth:rwptms_auth"
  "postgres-users:rwptms_users"
  "postgres-projects:rwptms_projects"
  "postgres-tasks:rwptms_tasks"
  "postgres-time:rwptms_time"
  "postgres-agent:rwptms_agent"
  "postgres-screenshots:rwptms_screenshots"
  "postgres-reports:rwptms_reports"
  "postgres-notif:rwptms_notif"
  "postgres-billing:rwptms_billing"
  "postgres-admin:rwptms_admin"
  "postgres-comm:rwptms_comm"
  "postgres-notion:rwptms_notion"
  "postgres-meeting:rwptms_meeting"
  "postgres-platform:rwptms_platform"
  "postgres-support:rwptms_support"
  "postgres-compliance:rwptms_compliance"
)

echo "Backing up Postgres databases to $BACKUP_DIR"
for entry in "${DATABASES[@]}"; do
  svc="${entry%%:*}"
  db="${entry##*:}"
  out="$BACKUP_DIR/${db}.dump"
  echo "  -> $svc ($db)"
  docker compose -f "$COMPOSE_FILE" exec -T "$svc" \
    pg_dump -U "${POSTGRES_USER:-rwptms}" -Fc "$db" > "$out"
done

if command -v mc >/dev/null 2>&1 && [[ -n "${MINIO_ALIAS:-}" ]]; then
  echo "Uploading dumps to MinIO bucket rwptms-backups"
  mc mirror --overwrite "$BACKUP_DIR" "${MINIO_ALIAS}/rwptms-backups/${DATE_TAG}/"
fi

echo "Backup complete: $BACKUP_DIR"
