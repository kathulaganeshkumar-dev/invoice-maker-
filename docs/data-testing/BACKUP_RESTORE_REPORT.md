# Backup & Restore Report

**Test Suites**: [data_testing_migration_backup_e2e.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/data_testing_migration_backup_e2e.test.ts), [backupRestoreFull.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/backupRestoreFull.test.ts), [auto_backup_retention.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/auto_backup_retention.test.ts), [settings-backup-wipe.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/settings-backup-wipe.test.ts).

- **Full Backup Creation & Inspection**: **PASS** (`BackupRestoreService.createFullBackup()` produces valid SQLite3 snapshot with exact invoice totals `2360.00`, balance `1360.00`, and stock `8`).
- **Multi-Company Wipe-and-Restore Cycles**: **PASS** (5 repeated wipe-and-restore cycles + on-demand PDF generation verified).
- **Automated Daily Rolling Backup & Retention**: **PASS** (6/6 tests passed).
