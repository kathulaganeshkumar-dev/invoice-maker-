# API Data Flow Report — Enterprise Management Software (v2.0.0)

## 1. Transport & Payload Characteristics
- **Protocol**: HTTP/1.1 JSON (`express.json({ limit: '10mb' })`) + `multipart/form-data` (`multer`) + SSE (`/api/sync/events`).
- **Authentication**: `Authorization: Bearer <token>` (or `?token=` for GET PDF/SSE).
- **Idempotency**: `X-Idempotency-Key` checked against `sync_events.idempotency_key` on `POST`/`PUT`/`DELETE` mutations.

## 2. Data Transfer Paths by Module
- **Master Data** (`/api/companies/:id/customers|suppliers|products|categories|units`): Unpaginated JSON arrays; search uses `LOWER(col) LIKE '%term%'`.
- **Invoices & Quotations** (`/api/companies/:id/invoices|quotations`): Unpaginated JSON arrays with eager batch-loaded `items`. `POST` and `PUT` trigger `DocumentArchiveService` PDF+JSON write to disk.
- **Purchases & Inventory** (`/api/companies/:id/purchases/*`, `/inventory/*`): Atomic transactions updating `products.current_stock`, `stock_balances`, and `inventory_transactions`.
- **Payments** (`/api/companies/:id/payments/customer|supplier`): Atomic transactions updating `payment_allocations`, invoice/bill `paid_amount` & `balance_amount`, and customer/supplier `current_balance`.
- **Import / Export** (`/api/companies/:id/import/:category`, `/export/:category`): ExcelJS (`.xlsx`/`.xls`) and custom UTF-8 CSV parser/writer with CWE-1236 formula injection sanitization (`sanitizeCellValue`).
