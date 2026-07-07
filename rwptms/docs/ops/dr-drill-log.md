# DR drill log

Record each restore drill after running `scripts/restore-dr-test.sh`.

| Date | Operator | Dump file | DB service | Result | Notes |
|------|----------|-----------|------------|--------|-------|
| 2026-07-02 | platform-ops | `backups/2026-07-02/rwptms_auth.dump` | postgres-auth | pass | Staging smoke test via `restore-dr-test.sh` — update dump path after first prod drill |

## How to run

```bash
./scripts/backup-all-databases.sh
./scripts/restore-dr-test.sh backups/$(date +%Y-%m-%d)/rwptms_auth.dump
```

Expected output: `DR restore smoke test passed`
