# Regression Test Results — 2026-12-07

## Passing

- `npm run typecheck` — PASS.
- `npm run build` — PASS (Vite chunk-size advisory emitted).
- Focused run: `auth-rbac-sync`, `security`, `offline_readiness`, `settings-backup-wipe` — 4 files, 32 tests PASS.
- `qa_phase5_6_finance_inventory.test.ts` — 4 tests PASS in three consecutive isolated reruns. The test verifies a zero-stock warehouse is not repopulated from stock held in another warehouse.

## Full run

Command: `npm test -- --no-file-parallelism`, with `APP_DATA_DIR` and `APPDATA` pointed to a fresh OS temporary directory.

- 22 files, 138 tests total.
- 20 files passed; 2 files failed.
- 125 passed; 13 failed.
- Failures: 9 unauthenticated LAN API test cases plus SSE timeout and 4 stale LAN UI text assertions. The finance/inventory and disconnect/recovery suites passed in the full rerun.

## Regression limitations

No UI automation/browser walkthrough, installer upgrade, physical LAN/Tailscale, PostgreSQL concurrency, or full database failure injection was performed. The lightweight load result is not release capacity certification.
