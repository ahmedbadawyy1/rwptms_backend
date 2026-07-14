#!/usr/bin/env bash
# compute-services.sh
# Determines which compose services need to be deployed.
#
# Required env vars (set by the workflow step):
#   EVENT_NAME      — github.event_name
#   INPUT_SERVICES  — inputs.services (workflow_dispatch only, may be empty)
#   CHANGED_FILES   — steps.changed.outputs.all_changed_files (space-separated)

set -euo pipefail

ALL_SERVICES="gateway ws-gateway auth-svc user-svc project-svc task-svc \
  time-svc agent-svc screenshot-svc report-svc notif-svc billing-svc \
  admin-svc comm-svc notion-svc meeting-svc platform-svc support-svc \
  compliance-svc collab-svc"

# ── Manual trigger: use the provided list ─────────────────────────────────────
if [ "${EVENT_NAME:-}" = "workflow_dispatch" ] && [ -n "${INPUT_SERVICES:-}" ]; then
  SERVICES_JSON=$(echo "$INPUT_SERVICES" | jq -Rc 'split(" ") | map(select(length > 0))')
  echo "services=$SERVICES_JSON" >> "$GITHUB_OUTPUT"
  echo "has_changes=true"        >> "$GITHUB_OUTPUT"
  echo "Manual deploy: $INPUT_SERVICES"
  exit 0
fi

CHANGED="${CHANGED_FILES:-}"

# ── Shared code changed → rebuild everything ──────────────────────────────────
if echo "$CHANGED" | grep -qE 'rwptms/(libs/|Dockerfile|package\.json|pnpm-lock\.yaml)'; then
  SERVICES_JSON=$(echo "$ALL_SERVICES" | jq -Rc 'split(" ") | map(select(length > 0))')
  echo "services=$SERVICES_JSON" >> "$GITHUB_OUTPUT"
  echo "has_changes=true"        >> "$GITHUB_OUTPUT"
  echo "Shared code changed — full deploy triggered"
  exit 0
fi

# ── Extract per-service changes from apps/ ────────────────────────────────────
SERVICES=$(echo "$CHANGED" \
  | tr ' ' '\n' \
  | grep 'rwptms/apps/' \
  | sed 's|rwptms/apps/\([^/]*\)/.*|\1|' \
  | sort -u \
  | tr '\n' ' ' \
  | xargs)  # trim whitespace

if [ -z "$SERVICES" ]; then
  echo "has_changes=false" >> "$GITHUB_OUTPUT"
  echo "services=[]"       >> "$GITHUB_OUTPUT"
  echo "No app service changes detected"
  exit 0
fi

SERVICES_JSON=$(echo "$SERVICES" | jq -Rc 'split(" ") | map(select(length > 0))')
echo "services=$SERVICES_JSON" >> "$GITHUB_OUTPUT"
echo "has_changes=true"        >> "$GITHUB_OUTPUT"
echo "Changed services: $SERVICES"