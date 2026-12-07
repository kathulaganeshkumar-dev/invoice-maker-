# Release Notes — Enterprise Management Software (v2.0.0 QA Release Candidate)

**Branch**: `qa-release-audit`  
**Date**: 2026-12-07

## Critical & High-Severity Fixes Included
- **GST & GSTR-1 Reporting (`BUG-001`)**: Fixed `ReportService` HSN summary field mapping (`integrated_tax`, `central_tax`, `state_ut_tax`) so GSTR-1 Table 12, Excel, and JSON exports report accurate tax totals instead of `0.00`, and fixed `validateGSTIN()` boolean check for GSTIN mismatch counting.
- **Multi-Warehouse Inventory Integrity (`BUG-003`)**: Fixed `InventoryService.ensureStockBalances()` so viewing stock balances no longer overwrites depleted (`0.00`) warehouse rows with `products.current_stock`.
- **Invoice Immutability & Partial Update Safety (`BUG-004`)**: Fixed `InvoiceService.updateInvoice()` so partial updates preserve existing line items instead of zeroing `grand_total`, and blocked edits on `PAID`, `PARTIALLY_PAID`, `CLOSED`, `CANCELLED`, or payment-allocated invoices.
- **Server-Side RBAC Hardening (`BUG-005`)**: Closed RBAC bypasses on `/purchases/*`, `/companies/*` mutations, `/activity`, `PATCH` routes, and `/auth/change-password` (now requires `current_password`).
- **Atomic First-Time Admin Bootstrap (`BUG-006`)**: Wrapped `AuthService.bootstrapAdmin()` in a database transaction to prevent duplicate Super Admin creation under concurrent requests.
- **TypeScript & `ts-node` Startup (`BUG-002`)**: Fixed `routes.ts` (`savedPath`) and `documentArchiveService.ts` (`branch || undefined`) so `npm run typecheck` and `npm run start` pass cleanly.
