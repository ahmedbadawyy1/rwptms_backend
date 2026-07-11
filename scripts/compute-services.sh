ALL_SERVICES="gateway ws-gateway auth-svc user-svc project-svc task-svc \
            time-svc agent-svc screenshot-svc report-svc notif-svc billing-svc \
            admin-svc comm-svc notion-svc meeting-svc platform-svc support-svc \
            compliance-svc"

# ── Manual trigger: use the provided list ──────────────────
if [ "${{ github.event_name }}" = "workflow_dispatch" ] && [ -n "${{ inputs.services }}" ]; then
SERVICES_JSON=$(echo "${{ inputs.services }}" | \
    jq -Rc 'split(" ") | map(select(length > 0))')
echo "services=$SERVICES_JSON" >> "$GITHUB_OUTPUT"
echo "has_changes=true"        >> "$GITHUB_OUTPUT"
echo "Manual deploy: ${{ inputs.services }}"
exit 0
fi

CHANGED="${{ steps.changed.outputs.all_changed_files }}"

# ── Shared code changed → rebuild everything ───────────────
if echo "$CHANGED" | grep -qE 'rwptms/(libs/|Dockerfile|package\.json|pnpm-lock\.yaml)'; then
SERVICES_JSON=$(echo "$ALL_SERVICES" | jq -Rc 'split(" ") | map(select(length > 0))')
echo "services=$SERVICES_JSON" >> "$GITHUB_OUTPUT"
echo "has_changes=true"        >> "$GITHUB_OUTPUT"
echo "Shared code changed — full deploy triggered"
exit 0
fi

# ── Extract per-service changes from apps/ ─────────────────
SERVICES=$(echo "$CHANGED" \
| tr ' ' '\n' \
| grep 'rwptms/apps/' \
| sed 's|rwptms/apps/\([^/]*\)/.*|\1|' \
| sort -u \
| tr '\n' ' ' \
| xargs)   # trim whitespace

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