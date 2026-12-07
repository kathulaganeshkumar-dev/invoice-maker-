# Database Architecture — Enterprise Management Software (v2.0.0)

## 1. Engine & Connection Management (`src/server/database/connection.ts`)
- **Query Builder**: `knex` (`^3.1.0`)
- **Primary Engine (Default)**: SQLite 3 (`sqlite3 ^5.1.7`) in **WAL (Write-Ahead Logging)** mode.
  - Pool configuration: `min: 1, max: 1` (single writer connection in Node.js process to avoid `SQLITE_BUSY` intra-process contention).
  - SQLite Pragmas enforced on every connection:
    - `PRAGMA foreign_keys = ON;`
    - `PRAGMA journal_mode = WAL;`
    - `PRAGMA busy_timeout = 5000;`
    - `PRAGMA synchronous = NORMAL;`
- **Secondary Engine (Optional)**: PostgreSQL (`pg ^8.13.3`)
  - Pool configuration: `min: 0, max: 10`, `acquireTimeoutMillis: 2500`, `createTimeoutMillis: 2500`, `idleTimeoutMillis: 30000`.
  - Automatic fallback: If `targetType` is `'auto'` or `'postgres'` and PostgreSQL `SELECT 1` fails, the backend logs a warning and falls back to SQLite WAL.
- **Database File Locations**:
  - Dev / Node standalone: `<workspace>/data/invoice_manager.sqlite3` (overridable via `APP_DATA_DIR`).
  - Packaged Electron (installed): `%APPDATA%/enterprise-invoice-manager/data/invoice_manager.sqlite3`
  - Dev Electron (`!app.isPackaged`): `%APPDATA%/enterprise-invoice-manager-dev/data/invoice_manager.sqlite3`
  - Portable Electron (`PORTABLE_EXECUTABLE_DIR`): `<portable_dir>/data/invoice_manager.sqlite3`
  - Pre-migration automatic snapshots: `<data_dir>/backups/pre_migration_<timestamp>.sqlite3`

## 2. Client-Server Database Access Model
- Employee desktop clients (`LAN_CLIENT` mode) **do NOT open the SQLite file over SMB/network share**.
- All clients communicate over HTTP REST + SSE (`/api/*`) with the central Express backend on the Host PC (`LAN_HOST`).
- Only the central Express backend accesses the database file on its local disk.

## 3. Complete Schema Inventory (36 Tables in `src/server/database/migrations.ts`)
1. **System, Auth & Network**:
   - `app_settings`
   - `workstation_permissions`
   - `employees`
   - `employee_sessions`
   - `employee_login_history`
   - `sync_events`
   - `server_connection_profiles`
   - `audit_logs`
2. **Multi-Company & Configuration**:
   - `companies`
   - `branches`
   - `company_settings`
   - `company_terms_points`
   - `numbering_sequences`
   - `quotation_sequences`
   - `letterhead_templates`
   - `letterhead_template_overrides`
3. **Master Data**:
   - `categories`
   - `units`
   - `products`
   - `customers`
   - `customer_addresses`
   - `suppliers`
   - `warehouses`
4. **Sales & Quotations**:
   - `invoices`
   - `invoice_items`
   - `quotations`
   - `quotation_items`
5. **Purchases & Inventory**:
   - `purchase_orders`
   - `purchase_order_items`
   - `purchase_invoices`
   - `purchase_invoice_items`
   - `inventory_transactions`
   - `stock_balances`
6. **Payments & Allocations**:
   - `customer_payments`
   - `supplier_payments`
   - `payment_allocations`

## 4. Backup & Restore Architecture (`src/server/services/backupRestoreService.ts`)
- Supports **full database** and **per-company** (`INTO_COMPANY`) backup/inspect/restore.
- Uses `BACKUP_TABLE_ORDER` (35 tables in parent-to-child order; `server_connection_profiles` is excluded as host-local config).
- Pre-migration snapshot runs automatically before `runMigrations(db)` on SQLite startup.
- Rolling daily auto-backup (`data/backups/rolling/auto_backup_YYYY-MM-DD.sqlite3`) with configurable retention days and max count.

## 5. Baseline Observations / Risks
- **Test Isolation Gap**: `tests/offline_readiness.test.ts` and `tests/security.test.ts` initialize the default workspace `data/invoice_manager.sqlite3` instead of an isolated temp database, generating `pre_migration_*.sqlite3` snapshots in `data/backups/` during test runs.
- **SQLite Concurrency Target (25–50 Employees)**: SQLite with `pool: { min: 1, max: 1 }` serializes all writes through one Node.js connection. Under 25–50 simultaneous write-heavy users, we must benchmark `SQLITE_BUSY` / lock wait times and P95/P99 latency in Phase 10, and document when PostgreSQL should be recommended.
