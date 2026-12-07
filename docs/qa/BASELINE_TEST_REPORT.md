# Baseline Test Report — Enterprise Management Software (v2.0.0)

**Date**: 2026-12-07  
**Branch**: `qa-release-audit` (from `main` @ `8a6d1db`)  
**Backup**: `scratch/backup_baseline/data/`

## 1. TypeScript Compilation (`npm run typecheck`)
- **Status**: **FAIL** (13 errors)
  - `src/server/routes.ts(2281,65)` & `(2605,59)`: `Property 'pdfPath' does not exist on type '{ savedPath: string | null; error?: string | undefined; }'.` (Also blocks `npm run start` via `ts-node`.)
  - `src/server/services/documentArchiveService.ts(59,9)`: `Type 'Branch | null' is not assignable to type 'Branch | undefined'.`
  - `src/server/services/reportService.ts(515,62)`: `Property 'isValid' does not exist on type 'boolean'.` (`validateGSTIN` returns `boolean`, breaking GSTR-1 GSTIN mismatch detection.)
  - `src/server/services/reportService.ts(737-739, 1201-1203, 1328-1330)`: `Property 'igst_amount' | 'cgst_amount' | 'sgst_amount' does not exist on type 'HsnSummaryRow'.` (`HsnSummaryRow` uses `integrated_tax`, `central_tax`, `state_ut_tax`, causing GSTR-1 Table 12 & Excel/JSON HSN exports to output `0.00`.)

## 2. Automated Vitest Suite (`npx vitest run tests/ --no-file-parallelism`)
- **Test Files**: `14 passed | 3 failed (17 total)`
- **Tests**: `111 passed | 14 failed (125 total)`
- **Duration**: `132.75s`

### Passing Test Suites (14/17)
- `tests/auth-rbac-sync.test.ts` (7/7)
- `tests/auto_backup_retention.test.ts` (6/6)
- `tests/backupRestoreFull.test.ts` (2/2)
- `tests/comprehensive_audit.test.ts` (14/14)
- `tests/date_input.test.ts` (7/7)
- `tests/finance.test.ts` (5/5)
- `tests/gstState.test.ts` (5/5)
- `tests/integration.test.ts` (11/11)
- `tests/numbering.test.ts` (2/2)
- `tests/offline_readiness.test.ts` (9/9)
- `tests/settings-backup-wipe.test.ts` (5/5)
- `tests/termsIsolation.test.ts` (1/1)
- `tests/varun_invoice.test.ts` (11/11)
- `tests/varun_quotation.test.ts` (10/10)

### Failing Test Suites (3/17)
1. `tests/lan_data_transfer.test.ts` (9/11 failed): Requests lack Bearer auth tokens introduced in `59ab79d`, resulting in `401 Unauthorized` and a 60s SSE timeout.
2. `tests/lan_ui.test.ts` (4/8 failed): Asserts removed Standalone mode UI strings (`'Standalone / LAN Setup'`, `'1. Standalone Mode'`, `'2. LAN Multi-User Mode'`, `'Connect to Main Office PC'`) removed in `8a6d1db`.
3. `tests/security.test.ts` (1/11 failed): `Direct Desktop-to-Desktop LAN config` asserts `initial.role === 'STANDALONE'`, whereas `electron/lanConfig.ts` now defaults to `'LAN_HOST'`.
