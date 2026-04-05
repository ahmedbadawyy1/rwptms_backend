#!/usr/bin/env bash
set -euo pipefail
# TypeORM CLI must load entities with ts-node (emitDecoratorMetadata). tsx/esbuild cannot emit decorator metadata.
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"
export TS_NODE_PROJECT="${TS_NODE_PROJECT:-tsconfig.typeorm.json}"
unset TS_NODE_TRANSPILE_ONLY
exec node -r tsconfig-paths/register -r ts-node/register ./node_modules/typeorm/cli.js "$@"
