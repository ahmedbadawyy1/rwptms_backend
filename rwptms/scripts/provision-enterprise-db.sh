#!/usr/bin/env bash
# provision-enterprise-db.sh
#
# Provision a dedicated PostgreSQL database for an Enterprise org.
# Run this script when closing an Enterprise deal and the customer
# has selected "Cloud Dedicated" deployment.
#
# Usage:
#   ORG_ID=<uuid> ORG_SLUG=<slug> bash scripts/provision-enterprise-db.sh
#
# Required environment:
#   ORG_ID          — UUID of the organization (from user-svc organizations table)
#   ORG_SLUG        — Slug of the organization (e.g. str)
#   POSTGRES_HOST   — Host of the shared Postgres server (default: localhost)
#   POSTGRES_PORT   — Port (default: 5432)
#   POSTGRES_USER   — Superuser (default: rwptms)
#   POSTGRES_PASS   — Superuser password
#
# After running this script:
#   1. Update organizations.tenant_tier = 'dedicated_instance' for this org
#   2. Update organizations.db_connection_key = "enterprise_${ORG_SLUG}"
#   3. Add ENTERPRISE_DB_CONNECTIONS_enterprise_${ORG_SLUG} to .env.production
#   4. Restart all domain services so they pick up the new connection key

set -euo pipefail

ORG_ID="${ORG_ID:?ORG_ID is required}"
ORG_SLUG="${ORG_SLUG:?ORG_SLUG is required}"
PG_HOST="${POSTGRES_HOST:-localhost}"
PG_PORT="${POSTGRES_PORT:-5432}"
PG_USER="${POSTGRES_USER:-rwptms}"
PG_PASS="${POSTGRES_PASS:?POSTGRES_PASS is required}"
DB_NAME="rwptms_ent_${ORG_SLUG}"
DB_USER="rwptms_ent_${ORG_SLUG}"
DB_PASS=$(openssl rand -base64 32 | tr -d '/+=' | head -c 32)

export PGPASSWORD="${PG_PASS}"

echo ""
echo "=== RWPTMS Enterprise DB Provisioning ==="
echo "Org ID:   ${ORG_ID}"
echo "Org slug: ${ORG_SLUG}"
echo "DB name:  ${DB_NAME}"
echo "DB user:  ${DB_USER}"
echo ""

# 1. Create dedicated database user
echo "[1/5] Creating DB user ${DB_USER}..."
psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" postgres <<SQL
DO \$\$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = '${DB_USER}') THEN
    CREATE ROLE "${DB_USER}" LOGIN PASSWORD '${DB_PASS}';
    RAISE NOTICE 'Created role ${DB_USER}';
  ELSE
    ALTER ROLE "${DB_USER}" WITH PASSWORD '${DB_PASS}';
    RAISE NOTICE 'Updated password for existing role ${DB_USER}';
  END IF;
END
\$\$;
SQL

# 2. Create dedicated database
echo "[2/5] Creating database ${DB_NAME}..."
psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" postgres <<SQL
SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid();
SQL
psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" postgres -c \
  "CREATE DATABASE \"${DB_NAME}\" OWNER \"${DB_USER}\";" 2>/dev/null || \
  echo "Database ${DB_NAME} already exists, continuing..."

# 3. Grant privileges
echo "[3/5] Granting privileges..."
psql -h "${PG_HOST}" -p "${PG_PORT}" -U "${PG_USER}" postgres <<SQL
GRANT ALL PRIVILEGES ON DATABASE "${DB_NAME}" TO "${DB_USER}";
SQL

# 4. Run migrations against the new database
CONNECTION_URL="postgresql://${DB_USER}:${DB_PASS}@${PG_HOST}:${PG_PORT}/${DB_NAME}"
echo "[4/5] Running schema migrations..."
cd "$(dirname "${BASH_SOURCE[0]}")/.."
USERS_DB_URL="${CONNECTION_URL}" pnpm migration:run:user-svc || true

# 5. Output the connection key env var to add to .env.production
CONNECTION_KEY="enterprise_${ORG_SLUG}"
echo ""
echo "[5/5] Done. Add the following to .env.production:"
echo ""
echo "  ENTERPRISE_DB_CONNECTIONS_${CONNECTION_KEY}=${CONNECTION_URL}"
echo ""
echo "Then update the organization in the database:"
echo ""
echo "  UPDATE organizations"
echo "    SET tenant_tier = 'dedicated_instance',"
echo "        db_connection_key = '${CONNECTION_KEY}'"
echo "    WHERE id = '${ORG_ID}';"
echo ""
echo "Finally, restart all domain microservices."
echo ""
echo "=== Provisioning complete ==="
