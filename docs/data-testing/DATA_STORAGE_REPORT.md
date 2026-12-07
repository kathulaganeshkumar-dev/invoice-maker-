# Data Storage Report — Enterprise Management Software (v2.0.0)

## 1. Storage Locations (`getDefaultDataDir()`)
- **Database**: `<dataDir>/invoice_manager.sqlite3` (+ `-wal` and `-shm` sidecar files).
- **Automated Rolling Backups**: `<dataDir>/backups/rolling/auto_backup_YYYY-MM-DD.sqlite3`.
- **Pre-Migration Snapshots**: `<dataDir>/backups/pre_migration_<timestamp>.sqlite3`.
- **Archived Invoices / Quotations / Purchases**: `<dataDir>/<invoices|quotations|purchases>/<sanitized_company_name>/<doc_number>.{pdf,json}`.
- **Letterhead Templates**: `<dataDir>/letterheads/<companyId>/`.
- **Application Logs**: `<dataDir>/logs/server-YYYY-MM-DD.log`.
- **LAN & DB Configs**: `<dataDir>/lan-config.json`, `<dataDir>/db-config.json`.
