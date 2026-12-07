# Database Schema & Indexing Report — Enterprise Management Software (v2.0.0)

**Engine**: SQLite 3 (`WAL` mode, `foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`) or PostgreSQL (`pg`).  
**Total Tables**: 36 (defined in `src/server/database/migrations.ts`).

## 1. Key Tables & Relationships
- **Multi-Company Core**: `companies (1) ──< branches`, `companies (1) ──< company_settings`, `companies (1) ──< numbering_sequences`, `companies (1) ──< quotation_sequences`.
- **Master Data**: `customers (1) ──< customer_addresses`, `suppliers`, `categories`, `units`, `products`, `warehouses`.
- **Sales**: `invoices (1) ──< invoice_items`, `quotations (1) ──< quotation_items`.
- **Purchases**: `purchase_orders (1) ──< purchase_order_items`, `purchase_invoices (1) ──< purchase_invoice_items`.
- **Inventory**: `inventory_transactions` (references `company_id`, `warehouse_id`, `product_id`, `reference_document_id`), `stock_balances` (`company_id`, `warehouse_id`, `product_id`).
- **Payments**: `customer_payments`, `supplier_payments`, `payment_allocations`.
- **Auth & Sync**: `employees (1) ──< employee_sessions`, `employee_login_history`, `sync_events`, `audit_logs`, `server_connection_profiles`, `workstation_permissions`.

## 2. Existing Indexes Audit
- Most tables have `company_id` or `(company_id, status)` / `(company_id, document_type)` / `(company_id, name)` indexes.
- **Missing High-Value Indexes for 50k–100k Scale**:
  - `invoices(company_id, invoice_date)` & `invoices(company_id, created_at)` (used in date-range GST reports & default `ORDER BY created_at DESC`!).
  - `customers(company_id, mobile)` & `customers(company_id, gstin)` (used in duplicate/search lookups).
  - `products(company_id, sku)` & `products(company_id, hsn_or_sac)`.
  - `inventory_transactions(company_id, reference_document_id)` (used on invoice edit/cancel!).
