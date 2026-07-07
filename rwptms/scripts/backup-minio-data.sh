#!/usr/bin/env bash
set -euo pipefail

DATE_TAG="${DATE_TAG:-$(date +%Y-%m-%d)}"
MINIO_ALIAS="${MINIO_ALIAS:-local}"

if ! command -v mc >/dev/null 2>&1; then
  echo "mc (MinIO client) required" >&2
  exit 1
fi

echo "Mirroring MinIO data to rwptms-backups/minio-data/${DATE_TAG}/"
mc mirror --overwrite "${MINIO_ALIAS}/" "${MINIO_ALIAS}/rwptms-backups/minio-data/${DATE_TAG}/"
echo "MinIO mirror complete"
