#!/usr/bin/env bash
# Run backend/seed-demo-data.sql against each RWPTMS Postgres database in order.
# Requires: psql, migrations applied (pnpm migrate:all from rwptms/), and *_DB_URL in env.
#
# Usage:
#   cd backend
#   export USERS_DB_URL="postgresql://..."  # or: set -a && source rwptms/.env && set +a
#   ./scripts/run-seed-demo-data.sh
#
# Optional:
#   SEED_SQL=/path/to/seed-demo-data.sql ./scripts/run-seed-demo-data.sh
#   MONTH_SQL=/path/to/seed-demo-data-month-extension.sql  # default: backend/seed-demo-data-month-extension.sql
#   SKIP_MONTH_EXTENSION=1 ./scripts/run-seed-demo-data.sh  # skip ~30-day bulk after main seed

set -euo pipefail

BACKEND_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SEED_SQL="${SEED_SQL:-$BACKEND_ROOT/seed-demo-data.sql}"
MONTH_SQL="${MONTH_SQL:-$BACKEND_ROOT/seed-demo-data-month-extension.sql}"

if [[ ! -f "$SEED_SQL" ]]; then
  echo "error: seed file not found: $SEED_SQL" >&2
  exit 1
fi

if ! command -v psql >/dev/null 2>&1; then
  echo "error: psql not found. Install PostgreSQL client tools (e.g. brew install libpq && brew link --force libpq)." >&2
  exit 1
fi

# Load only *_DB_URL from rwptms/.env if present (avoids sourcing broken/secret .env lines)
ENV_FILE="$BACKEND_ROOT/rwptms/.env"
load_db_urls_from_env_file() {
  [[ -f "$ENV_FILE" ]] || return 0
  local line key val
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" =~ ^[[:space:]]*# ]] && continue
    [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || continue
    key="${BASH_REMATCH[1]}"
    [[ "$key" == *_DB_URL ]] || continue
    val="${BASH_REMATCH[2]}"
    val="${val%$'\r'}"
    if [[ "$val" =~ ^\".*\"$ ]]; then val="${val#\"}"; val="${val%\"}"; fi
    if [[ "$val" =~ ^\'.*\'$ ]]; then val="${val#\'}"; val="${val%\'}"; fi
    export "$key=$val"
  done <"$ENV_FILE"
}
load_db_urls_from_env_file

require_url() {
  local name="$1"
  local val="${!name:-}"
  if [[ -z "$val" ]]; then
    echo "error: $name is not set (add it to rwptms/.env or export it)" >&2
    exit 1
  fi
}

# Extract lines after start marker until line matching end marker (exclusive).
section_sql() {
  local start="$1"
  local end="$2"
  awk -v s="$start" -v e="$end" '
    $0 ~ e { exit }
    p { print }
    $0 ~ s { p = 1 }
  ' "$SEED_SQL"
}

section_sql_file() {
  local start="$1"
  local end="$2"
  local file="$3"
  awk -v s="$start" -v e="$end" '
    $0 ~ e { exit }
    p { print }
    $0 ~ s { p = 1 }
  ' "$file"
}

run_psql() {
  local label="$1"
  local url="$2"
  echo ">>> $label"
  section_sql "$3" "$4" | psql "$url" -v ON_ERROR_STOP=1
  echo "<<< ok: $label"
}

run_psql_file() {
  local label="$1"
  local url="$2"
  local start="$3"
  local end="$4"
  local file="$5"
  echo ">>> $label"
  section_sql_file "$start" "$end" "$file" | psql "$url" -v ON_ERROR_STOP=1
  echo "<<< ok: $label"
}

require_url USERS_DB_URL
require_url AUTH_DB_URL
require_url PROJECTS_DB_URL
require_url TASKS_DB_URL
require_url TIME_DB_URL
require_url AGENT_DB_URL
require_url SCREENSHOTS_DB_URL
require_url REPORTS_DB_URL
require_url NOTIF_DB_URL
require_url ADMIN_DB_URL
require_url COMM_DB_URL

echo "Using seed file: $SEED_SQL"
echo "Order: users → auth → project → task → time → agent → screenshots → reports → notif → admin → comm → auth (invitation)"

# Note: awk needs escaped ')' in section headers (e.g. 1\) not 1) or regex breaks).
run_psql "user-svc (rwptms_users)" "$USERS_DB_URL" '^-- 1\) user-svc' '^-- 2\) auth-svc'
run_psql "auth-svc — users & passwords" "$AUTH_DB_URL" '^-- 2\) auth-svc' '^-- 3\) project-svc'
run_psql "project-svc" "$PROJECTS_DB_URL" '^-- 3\) project-svc' '^-- 4\) task-svc'
run_psql "task-svc" "$TASKS_DB_URL" '^-- 4\) task-svc' '^-- 5\) time-svc'
run_psql "time-svc" "$TIME_DB_URL" '^-- 5\) time-svc' '^-- 6\) agent-svc'
run_psql "agent-svc" "$AGENT_DB_URL" '^-- 6\) agent-svc' '^-- 7\) screenshot-svc'
run_psql "screenshot-svc" "$SCREENSHOTS_DB_URL" '^-- 7\) screenshot-svc' '^-- 8\) report-svc'
run_psql "report-svc" "$REPORTS_DB_URL" '^-- 8\) report-svc' '^-- 9\) notif-svc'
run_psql "notif-svc" "$NOTIF_DB_URL" '^-- 9\) notif-svc' '^-- 10\) admin-svc'
run_psql "admin-svc" "$ADMIN_DB_URL" '^-- 10\) admin-svc' '^-- 11\) comm-svc'
run_psql "comm-svc" "$COMM_DB_URL" '^-- 11\) comm-svc' '^-- 12\) auth-svc'
run_psql "auth-svc — invitation token" "$AUTH_DB_URL" '^-- 12\) auth-svc' '^-- End of seed script'

if [[ -z "${SKIP_MONTH_EXTENSION:-}" && -f "$MONTH_SQL" ]]; then
  echo "Applying month extension: $MONTH_SQL (set SKIP_MONTH_EXTENSION=1 to skip)"
  run_psql_file "time-svc — month bulk" "$TIME_DB_URL" '^-- 13\) time-svc' '^-- 14\) agent-svc' "$MONTH_SQL"
  run_psql_file "agent-svc — month bulk" "$AGENT_DB_URL" '^-- 14\) agent-svc' '^-- 15\) screenshot-svc' "$MONTH_SQL"
  run_psql_file "screenshot-svc — month bulk" "$SCREENSHOTS_DB_URL" '^-- 15\) screenshot-svc' '^-- 16\) report-svc' "$MONTH_SQL"
  run_psql_file "report-svc — month bulk" "$REPORTS_DB_URL" '^-- 16\) report-svc' '^-- 17\) task-svc' "$MONTH_SQL"
  run_psql_file "task-svc — month bulk" "$TASKS_DB_URL" '^-- 17\) task-svc' '^-- 18\) notif-svc' "$MONTH_SQL"
  run_psql_file "notif-svc — month bulk" "$NOTIF_DB_URL" '^-- 18\) notif-svc' '^-- 19\) comm-svc' "$MONTH_SQL"
  run_psql_file "comm-svc — month bulk" "$COMM_DB_URL" '^-- 19\) comm-svc' '^-- End of month extension' "$MONTH_SQL"
else
  if [[ -n "${SKIP_MONTH_EXTENSION:-}" ]]; then
    echo "Skipped month extension (SKIP_MONTH_EXTENSION is set)."
  elif [[ ! -f "$MONTH_SQL" ]]; then
    echo "No month extension file at $MONTH_SQL (optional)."
  fi
fi

echo "Done. Login (demo): admin@acme.com / password (see header in seed-demo-data.sql)."
