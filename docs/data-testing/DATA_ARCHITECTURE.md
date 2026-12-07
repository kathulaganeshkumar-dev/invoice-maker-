# Data Architecture Report — Enterprise Management Software (v2.0.0)

## 1. Complete Data Path

### Forward Write Path (Employee Application → Central Server → Database)
```
[Employee Desktop / Browser SPA]
  │  src/renderer/services/api.ts
  │  - Attaches Authorization: Bearer <token>, X-EIM-Device-Id, X-Idempotency-Key
  ▼  HTTP POST/PUT/DELETE (/api/*)
[Express API Server]
  │  src/server/index.ts -> src/server/routes.ts
  │  - CORS check (loopback, RFC1918, Tailscale 100.64.0.0/10)
  │  - requireAuth (SHA-256 token lookup in employee_sessions)
  │  - resolveRoutePermission (RBAC check)
  │  - Idempotency check (sync_events.idempotency_key)
  ▼
[Domain Service Layer]
  │  src/server/services/* (InvoiceService, MasterDataService, PurchaseService, PaymentService, etc.)
  │  - decimal.js financial calculations (ROUND_HALF_UP)
  │  - Knex db.transaction(...)
  ▼
[Central Database (Host Local Disk)]
  │  SQLite 3 WAL (data/invoice_manager.sqlite3, pool min:1 max:1, busy_timeout=5000, foreign_keys=ON)
  │  OR PostgreSQL (pool min:0 max:10)
  ▼
[Post-Commit Side Effects]
  - DocumentArchiveService writes PDF + JSON to <dataDir>/invoices|quotations|purchases/<company>/
  - AuditService writes audit_logs
  - SyncEvent recorded & broadcast via SSE (/api/sync/events)
```

### Reverse Read Path (Database → Backend → Frontend)
```
[Central Database] ──► [Knex Query (Service)] ──► [Express JSON Response] ──► [React State & Table Render]
```

## 2. Local vs. Central Storage Audit
- **Centralized in DB**: All companies, branches, employees, sessions, customers, suppliers, products, warehouses, stock, invoices, quotations, purchases, payments, letterheads, audit logs.
- **Local-Only (Per-PC)**:
  - `lan-config.json` (`LAN_HOST` vs `LAN_CLIENT`, `hostIp`, `port`, `deviceId`, `deviceName`) — intentionally per-workstation.
  - `localStorage` / `sessionStorage`: auth token, remembered username, `eim_lan_host_ip`, `eim_software_icon`.
- **Potential Inconsistency / Duplication Risks Identified**:
  1. **No Backend Pagination (`LIMIT`/`OFFSET`)**: `MasterDataService`, `InvoiceService`, `PurchaseService`, and `PaymentService` load entire tables on `GET` endpoints. At 50k–100k rows, `whereIn('invoice_id', invoiceIds)` will also exceed SQLite's parameter limit (`SQLITE_MAX_VARIABLE_NUMBER`) unless chunked!
  2. **Synchronous/Immediate Disk Archiving**: Every `POST /invoices` and `POST /invoices/:id/finalize` renders a full PDF (`pdf-lib`) + JSON file on the Host disk.
