#!/usr/bin/env bash
# Login → queue PDF export → poll → presigned download → save → open (macOS `open`, else xdg-open).
# Usage:
#   ./scripts/download-productivity-report-pdf.sh [startDate] [endDate]
# Env:
#   GATEWAY=http://127.0.0.1:3000  EMAIL=...  PASSWORD=...  OUT=/tmp/report-from-user-token.pdf
#   TEAM_ID / EMPLOYEE_USER_ID — optional query params (managers: team or another user)

set -euo pipefail

GATEWAY="${GATEWAY:-http://127.0.0.1:3000}"
EMAIL="${EMAIL:-omar.hassan@acme.com}"
PASSWORD="${PASSWORD:-password}"
OUT="${OUT:-/tmp/report-from-user-token.pdf}"
START_DATE="${1:-2026-01-01}"
END_DATE="${2:-2026-04-30}"
EXTRA_QS=""
if [ -n "${TEAM_ID:-}" ]; then EXTRA_QS="${EXTRA_QS}&teamId=${TEAM_ID}"; fi
if [ -n "${EMPLOYEE_USER_ID:-}" ]; then EXTRA_QS="${EXTRA_QS}&userId=${EMPLOYEE_USER_ID}"; fi

die() { echo "error: $*" >&2; exit 1; }

command -v curl >/dev/null || die "curl required"
command -v python3 >/dev/null || die "python3 required"

TOKEN="$(
  curl -fsS "$GATEWAY/v1/auth/login" -X POST \
    -H 'Content-Type: application/json' \
    -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" |
    python3 -c "import sys,json; print(json.load(sys.stdin)['data']['access_token'])"
)" || die "login failed"

QUEUE="$(
  curl -fsS "${GATEWAY}/v1/reports/export?startDate=${START_DATE}&endDate=${END_DATE}${EXTRA_QS}" \
    -X POST \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d '{"format":"pdf"}'
)" || die "queue export failed"

EID="$(echo "$QUEUE" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['exportId'])")"

for _ in $(seq 1 60); do
  STATUS="$(
    curl -fsS "$GATEWAY/v1/reports/export/$EID" -H "Authorization: Bearer $TOKEN" |
      python3 -c "import sys,json; print(json.load(sys.stdin)['data']['status'])"
  )"
  if [ "$STATUS" = "ready" ]; then break; fi
  if [ "$STATUS" = "failed" ]; then die "export job failed"; fi
  sleep 0.4
done
[ "${STATUS:-}" = "ready" ] || die "export timed out (last status: ${STATUS:-unknown})"

DOWNLOAD_JSON="$(
  curl -fsS "$GATEWAY/v1/reports/export/$EID/download" -H "Authorization: Bearer $TOKEN"
)" || die "download URL failed"

URL="$(echo "$DOWNLOAD_JSON" | python3 -c "import sys,json; print(json.load(sys.stdin)['data']['downloadUrl'])")"

curl -fsSL "$URL" -o "$OUT" || die "could not fetch PDF"

echo "Saved: $OUT"
if command -v open >/dev/null 2>&1; then
  open "$OUT"
elif command -v xdg-open >/dev/null 2>&1; then
  xdg-open "$OUT"
else
  echo "Open the file manually: $OUT"
fi
