# Regression Test Report — Data Transfer, Volume & Workflow Testing

**Date**: 2026-12-07  
**Branch**: `qa-release-audit`

## 1. Automated Regression Verification
- **`npm run typecheck` (`tsc --noEmit`)**: **PASS** (0 errors)
- **Vitest Regression Suite (19 test files)**: **PASS** (**19 passed / 19**, **101 passed / 101** tests in `88.79s`)
  - Includes [data_testing_import_export_transfer.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/data_testing_import_export_transfer.test.ts) (2/2)
  - Includes [data_testing_migration_backup_e2e.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/data_testing_migration_backup_e2e.test.ts) (2/2)
  - Includes [qa_phase3_4_auth_rbac.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/qa_phase3_4_auth_rbac.test.ts) (3/3)
  - Includes [qa_phase5_6_finance_inventory.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/qa_phase5_6_finance_inventory.test.ts) (4/4)
  - Includes [qa_phase7_8_db_api_security.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/qa_phase7_8_db_api_security.test.ts) (3/3)
  - Includes [qa_phase12_disconnect_recovery.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/qa_phase12_disconnect_recovery.test.ts) (1/1)
  - Plus 13 core existing suites (`finance`, `gstState`, `numbering`, `date_input`, `termsIsolation`, `comprehensive_audit`, `settings-backup-wipe`, `backupRestoreFull`, `auto_backup_retention`, `integration`, `varun_invoice`, `varun_quotation`, `auth-rbac-sync`).
- **Progressive Volume Benchmark (`scratch/data_testing/volume_benchmark.ts`)**: **PASS** across **1,000 → 10,000 → 50,000 → 100,000** records (`200 OK` on all endpoints after `whereInChunked` + index fixes; `PRAGMA integrity_check = ok`).
- **Pre-Existing Legacy Test Drift**: `tests/lan_ui.test.ts`, `tests/lan_data_transfer.test.ts`, and `tests/security.test.ts` remain **NEEDS REVIEW** (pre-auth / pre-Standalone-removal test assertions).
- **Physical Multi-PC LAN / Tailscale**: **BLOCKED** (single Windows host available).
