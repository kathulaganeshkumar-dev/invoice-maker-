# Module Inventory — Enterprise Management Software (v2.0.0)

## 1. Frontend Modules (`src/renderer/views/` & `components/`)

| # | Module / Screen | Key File(s) | Access / Permission Key | Primary Backend APIs | Primary DB Tables |
|---|---|---|---|---|---|
| 1 | **First-Time Setup & Employee Login** | `LoginScreen.tsx`, `App.tsx` | Public (Bootstrap if 0 employees, else Login) | `/api/auth/bootstrap-status`, `/api/auth/bootstrap-admin`, `/api/auth/login`, `/api/auth/logout`, `/api/auth/me`, `/api/auth/change-password` | `employees`, `employee_sessions`, `employee_login_history` |
| 2 | **Company & Branch Selector** | `CompanyBranchModal.tsx` | Authenticated users | `/api/companies`, `/api/companies/:id/branches`, `/api/companies/:id/default` | `companies`, `branches`, `company_settings`, `numbering_sequences` |
| 3 | **Dashboard** | `DashboardView.tsx` | `dashboard.view` | `/api/companies/:id/reports/dashboard` | `invoices`, `purchase_invoices`, `customer_payments`, `supplier_payments`, `stock_balances` |
| 4 | **Activity Log** | `ActivityView.tsx` | Admin / Host (`isOwnerOrHost`) | `/api/companies/:id/activity`, `/api/companies/:id/activity/summary`, `/api/companies/:id/activity/export-csv` | `audit_logs` |
| 5 | **Work Summary** | `WorkSummaryView.tsx` | `reports.view` / `work_summary` | `/api/companies/:id/reports/staff-activity` | `audit_logs`, `invoices`, `quotations`, `employees` |
| 6 | **Invoices (Sales)** | `InvoicesView.tsx` | `invoices.*` | `/api/companies/:id/invoices`, `.../finalize`, `.../mark-paid`, `.../close`, `.../cancel`, `.../pdf` | `invoices`, `invoice_items`, `numbering_sequences`, `inventory_transactions`, `stock_balances`, `company_terms_points` |
| 7 | **Invoices (Other)** | `InvoicesView.tsx` (mode: OTHER) | `invoices.*` | Same as Invoices (Proforma, Credit Note, Debit Note, Delivery Challan) | `invoices`, `invoice_items`, `numbering_sequences` |
| 8 | **Quotations** | `QuotationsView.tsx` | `quotations.*` | `/api/companies/:id/quotations`, `.../status`, `.../convert-to-invoice`, `.../pdf`, `.../preview-number` | `quotations`, `quotation_items`, `quotation_sequences`, `company_terms_points` |
| 9 | **Customers** | `CustomersView.tsx`, `QuickAddCustomerModal.tsx` | `customers.*` | `/api/companies/:id/customers` | `customers`, `customer_addresses` |
| 10 | **Suppliers** | `SuppliersView.tsx`, `QuickAddSupplierModal.tsx` | `suppliers.*` | `/api/companies/:id/suppliers` | `suppliers` |
| 11 | **Products & Services** | `ProductsView.tsx` | `products.*` | `/api/companies/:id/products`, `/api/companies/:id/categories`, `/api/companies/:id/units` | `products`, `categories`, `units` |
| 12 | **Purchases (PO & Bills)** | `PurchasesView.tsx` | `purchases.*` | `/api/companies/:id/purchases/orders`, `/api/companies/:id/purchases/invoices`, `.../finalize` | `purchase_orders`, `purchase_order_items`, `purchase_invoices`, `purchase_invoice_items`, `inventory_transactions`, `stock_balances` |
| 13 | **Inventory & Stock** | `InventoryView.tsx` | `inventory.*` / `stock.*` | `/api/companies/:id/inventory/warehouses`, `.../balances`, `.../transactions`, `.../adjust`, `.../transfer` | `warehouses`, `stock_balances`, `inventory_transactions` |
| 14 | **Payments (AR/AP)** | `PaymentsView.tsx` | `invoices.*` / `payments` | `/api/companies/:id/payments/customer`, `/api/companies/:id/payments/supplier` | `customer_payments`, `supplier_payments`, `payment_allocations`, `invoices`, `purchase_invoices` |
| 15 | **Print Templates / Letterheads** | `LetterheadsView.tsx`, `TermsLibraryManager.tsx` | `settings.view` | `/api/companies/:id/letterheads`, `.../analyze-file`, `.../import`, `.../file`, `/api/companies/:id/terms-points` | `letterhead_templates`, `letterhead_template_overrides`, `company_terms_points` |
| 16 | **Reports & GST** | `ReportsView.tsx` | `reports.view` | `/api/companies/:id/reports/gst-sales`, `.../tally-gstr1`, `.../tally-gstr3b`, `.../tally-gstr2`, `.../gstr1-excel`, `.../gstr1-json` | `invoices`, `invoice_items`, `purchase_invoices`, `purchase_invoice_items` |
| 17 | **Employees & Monitor** | `EmployeeManagementView.tsx` | Admin (`employees.admin`) | `/api/employees`, `/api/employees/:id/*`, `/api/monitoring/overview`, `/api/monitoring/sessions/:id/terminate` | `employees`, `employee_sessions`, `employee_login_history`, `sync_events` |
| 18 | **Excel Import/Export** | `ImportExportView.tsx` | `settings.view` | `/api/companies/:id/export/:type`, `/api/export/template/:category`, `/api/companies/:id/import/:category` | `customers`, `suppliers`, `products`, `purchase_invoices`, `stock_balances`, `customer_payments`, `supplier_payments` |
| 19 | **Backup & Restore** | `BackupRestoreView.tsx` | `backup_restore.*` | `/api/backups`, `/api/backups/:filename/inspect`, `.../download`, `/api/backups/restore`, `/api/backups/upload-restore`, `/api/backups/auto-backup/*` | All 35 backup tables |
| 20 | **Settings & Preferences** | `ConfigurationModal.tsx`, `CentralServerConfigPanel.tsx`, `DatabasePersistenceCard.tsx` | `settings.*` / Admin | `/api/settings`, `/api/server-config`, `/api/system/lan-config`, `/api/system/tailscale/*`, `/api/database/*`, `/api/reset-all-data` | `app_settings`, `server_connection_profiles`, `workstation_permissions` |

## 2. Backend Services (`src/server/services/`)
- `authService.ts`: Employee auth, PBKDF2/scrypt password hashing, 12h sessions, 5-attempt / 15-min lockout, RBAC matrix, sync event logging.
- `companyService.ts`: Multi-company, branches, company settings, terms points.
- `masterDataService.ts`: Customers, addresses, suppliers, products, categories, units.
- `invoiceService.ts`: Sales/Other invoices, atomic numbering, GST calculation, finalization, cancellation, stock deduction.
- `quotationService.ts` & `quotationSequenceService.ts`: Quotations, status workflow, conversion to invoice.
- `purchaseService.ts`: Purchase orders, purchase bills, inward stock movement.
- `inventoryService.ts`: Warehouses, stock balances, adjustments, transfers, ledger transactions.
- `paymentService.ts`: Customer receipts, supplier payments, invoice/bill allocations.
- `reportService.ts`: Dashboard KPIs, GST sales, GSTR-1/2/3B, Excel/JSON exports.
- `pdfEngine.ts` & `documentArchiveService.ts`: Vector PDF generation (`pdf-lib`) & Host PC disk archiving.
- `letterheadService.ts`: Letterhead upload, Tesseract.js offline OCR layout detection.
- `importExportService.ts`: Excel/CSV import & formula-injection-safe export.
- `backupRestoreService.ts`: Full & per-company SQLite backup/restore + rolling auto-backup retention.
- `serverConfigService.ts`, `tailscaleService.ts`, `workstationService.ts`, `diagnosticsService.ts`, `logger.ts`, `pathSecurity.ts`, `diskSpaceGuard.ts`, `softwareIconService.ts`, `activityService.ts`, `numberingService.ts`.
