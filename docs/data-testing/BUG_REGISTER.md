# Data Testing Bug Register

| ID | Severity | Module / File | Description & Root Cause | Status |
|---|---|---|---|---|
| **DT-001** | **CRITICAL** | `invoiceService.ts`, `quotationService.ts`, `purchaseService.ts`, `paymentService.ts`, `reportService.ts`, `importExportService.ts` | Unchunked `.whereIn(...)` with 50,000–100,000 IDs crashed with `500 SQLITE_ERROR: too many SQL variables`. | **FIXED** |
| **DT-002** | **HIGH** | `migrations.ts` | Missing composite index on `invoices(company_id, created_at)` caused `USE TEMP B-TREE FOR ORDER BY` on every invoice list query, plus missing indexes on `invoice_date`, `customers.mobile`, `products.sku`, and `inventory_transactions.reference_document_id`. | **FIXED** |
| **DT-003** | **HIGH** | `inventoryService.ts` | `ensureStockBalances()` overwrote `0.00` warehouse stock with `products.current_stock` when another warehouse held stock. | **FIXED** |
| **DT-004** | **HIGH** | `invoiceService.ts` | Partial `updateInvoice()` wiped `invoice_items` and zeroed `grand_total` when `items` was omitted. | **FIXED** |
| **DT-005** | **HIGH** | `reportService.ts` | GSTR-1 HSN summary read `igst_amount`/`cgst_amount`/`sgst_amount` instead of `integrated_tax`/`central_tax`/`state_ut_tax` (returning `0.00`). | **FIXED** |
| **DT-006** | **MEDIUM** | `masterDataService.ts`, `invoiceService.ts`, `routes.ts` | List endpoints return unpaginated arrays (99 MB at 100k customers, 226 MB at 100k invoices). | **NEEDS REVIEW** |
