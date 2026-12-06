#!/usr/bin/env bash
# deploy-backend.sh
# Called by GitHub Actions: backend-deploy.yml
#
# Required env vars (injected by the workflow):
#   EC2_SSH_PRIVATE_KEY   — PEM private key content
#   EC2_HOST              — server IP or hostname
#   EC2_USER              — SSH user (e.g. root)
#   SERVICES              — space-separated compose service names
#   BRANCH                — git branch to deploy
#   GITHUB_TOKEN          — GitHub token for authenticated git pull + GHCR login
#   IMAGE_TAG             — git SHA of the image built in CI
#   REGISTRY              — GHCR registry prefix (e.g. ghcr.io/ahmedbadawyy1)

set -euo pipefail

# ── SSH setup ──────────────────────────────────────────────────────────────────
mkdir -p ~/.ssh
echo "${EC2_SSH_PRIVATE_KEY}" > ~/.ssh/deploy_key
chmod 600 ~/.ssh/deploy_key
ssh-keyscan -H "${EC2_HOST}" >> ~/.ssh/known_hosts

# ── Remote deploy ──────────────────────────────────────────────────────────────
ssh -i ~/.ssh/deploy_key -o StrictHostKeyChecking=no "${EC2_USER}@${EC2_HOST}" << EOF
set -e
SERVICES="${SERVICES}"
BRANCH="${BRANCH}"
GITHUB_TOKEN="${GITHUB_TOKEN}"
IMAGE_TAG="${IMAGE_TAG}"
REGISTRY="${REGISTRY}"
REPO_DIR=\$HOME/rwptms_backend
APP_DIR="\$REPO_DIR/rwptms"
REPO_URL="https://x-access-token:\${GITHUB_TOKEN}@github.com/ahmedbadawyy1/rwptms_backend.git"

echo "──────────────────────────────────────────"
echo "Branch  : \$BRANCH"
echo "Services: \$SERVICES"
echo "──────────────────────────────────────────"

# 1. Pull latest code
cd "\$REPO_DIR"
git remote set-url origin "\$REPO_URL"
git fetch origin "\$BRANCH"
git reset --hard "origin/\$BRANCH"

# 2. Pull pre-built image from GHCR
echo "==> Logging in to GHCR..."
echo "\$GITHUB_TOKEN" | docker login ghcr.io --username x-access-token --password-stdin

# Prefer public S3 image if server still pins the removed Docker Hub minio/minio.
if [ -f "\$APP_DIR/.env.production" ] && grep -qE '^MINIO_IMAGE=minio/minio' "\$APP_DIR/.env.production"; then
  echo "==> Updating MINIO_IMAGE to pgsty/silo (Docker Hub removed minio/minio)"
  sed -i.bak 's|^MINIO_IMAGE=minio/minio.*|MINIO_IMAGE=pgsty/silo:RELEASE.2026-11-09T00-00-00Z|' \
    "\$APP_DIR/.env.production"
fi

# Pull only the services being deployed — do not pull the whole stack
# (avoids failing on unrelated images like MinIO during a gateway-only deploy).
PULL_SERVICES=""
for SERVICE in \$SERVICES; do
  if [ "\$SERVICE" = "ws-gateway" ]; then
    PULL_SERVICES="\$PULL_SERVICES ws-gateway-1 ws-gateway-2"
  else
    PULL_SERVICES="\$PULL_SERVICES \$SERVICE"
  fi
done

echo "==> Pulling image(s) (tag: \$IMAGE_TAG):\$PULL_SERVICES"
RWPTMS_IMAGE_TAG=\$IMAGE_TAG RWPTMS_REGISTRY=\$REGISTRY \
  docker compose --env-file \$APP_DIR/.env.production -f \$APP_DIR/docker-compose.prod.yml \
  pull \$PULL_SERVICES

# 3. Recreate only the changed service containers
#    ws-gateway source maps to two compose services (ws-gateway-1, ws-gateway-2)
echo "==> Restarting services..."
for SERVICE in \$SERVICES; do
  if [ "\$SERVICE" = "ws-gateway" ]; then
    echo "  -> ws-gateway-1 + ws-gateway-2"
    RWPTMS_IMAGE_TAG=\$IMAGE_TAG RWPTMS_REGISTRY=\$REGISTRY \
      docker compose --env-file \$APP_DIR/.env.production -f \$APP_DIR/docker-compose.prod.yml \
      up -d --no-deps ws-gateway-1 ws-gateway-2
  else
    echo "  -> \$SERVICE"
    RWPTMS_IMAGE_TAG=\$IMAGE_TAG RWPTMS_REGISTRY=\$REGISTRY \
      docker compose --env-file \$APP_DIR/.env.production -f \$APP_DIR/docker-compose.prod.yml \
      up -d --no-deps "\$SERVICE"
  fi
done

# 4. Clean up dangling images
docker image prune -f

echo "==> Deploy complete"
EOF
