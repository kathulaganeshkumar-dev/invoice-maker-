# Bug Register — Enterprise Management Software (v2.0.0)

Every defect below includes reproduction steps, root cause, implemented fix, files changed, and verification test.

---

### BUG-001 (HIGH) — GSTR-1 HSN Summary & JSON Export Output `0.00` for All Taxes + GSTIN Mismatch Bug
- **Status**: **FIXED**
- **Description**: `ReportService` accessed `igst_amount`, `cgst_amount`, `sgst_amount` on `HsnSummaryRow` (which actually defines `integrated_tax`, `central_tax`, `state_ut_tax`), causing GSTR-1 Table 12 summary, GSTR-1 Excel export, and GSTR-1 JSON export to output `0.00` for all HSN taxes. Additionally, `validateGSTIN(gstin).isValid` was called on a `boolean` return value, flagging every 15-character GSTIN as invalid.
- **Files Changed**: [reportService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/reportService.ts)
- **Fix**: Updated `reportService.ts` lines 515, 737–739, 1201–1203, 1328–1330 to use `validateGSTIN(gstin)` and `integrated_tax` / `central_tax` / `state_ut_tax`.
- **Verification**: Verified via `npm run typecheck` (0 errors) and `tests/qa_phase5_6_finance_inventory.test.ts` Test 3 (GSTR-1 Table 12 & JSON HSN taxes `540`, `162`, `162` and `mismatchCount === 0`).

---

### BUG-002 (HIGH) — `ts-node` Startup Crash & Null `saved_on_host_path` in `routes.ts`
- **Status**: **FIXED**
- **Description**: `routes.ts` lines 2281 & 2605 read `archiveResult?.pdfPath` instead of `archiveResult?.savedPath`, causing `npm run start` (`ts-node src/server/index.ts`) to fail compilation and `saved_on_host_path` to always return `null`. `documentArchiveService.ts` line 59 also passed `Branch | null` where `Branch | undefined` was expected.
- **Files Changed**: [routes.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/routes.ts), [documentArchiveService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/documentArchiveService.ts)
- **Fix**: Changed `archiveResult?.pdfPath` to `archiveResult?.savedPath` and `branch` to `branch || undefined`.
- **Verification**: `npm run typecheck` passes with 0 errors.

---

### BUG-003 (CRITICAL) — Phantom Inventory Created When Viewing Stock Balances in Multi-Warehouse Setup
- **Status**: **FIXED**
- **Description**: `InventoryService.ensureStockBalances()` overwrote `stock_balances.quantity_on_hand` from `0.00` to `products.current_stock` whenever a warehouse row existed with `0.00` balance and another warehouse still held stock (`current_stock > 0`). Simply opening the Inventory & Stock screen manufactured phantom stock in the depleted warehouse.
- **Files Changed**: [inventoryService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/inventoryService.ts)
- **Fix**: Removed the `quantity_on_hand === 0` overwrite inside the `else` branch of `ensureStockBalances` so existing warehouse rows are never overwritten with `products.current_stock`.
- **Verification**: `tests/qa_phase5_6_finance_inventory.test.ts` Test 4 confirms `Main Warehouse` remains `0.00` while `Secondary Depot` holds `5.00` after `getStockBalances()`.

---

### BUG-004 (CRITICAL) — Partial `updateInvoice` Wiped Line Items & Zeroed `grand_total` on Finalized Invoices
- **Status**: **FIXED**
- **Description**: `InvoiceService.updateInvoice` defaulted `input.items` to `[]` when omitted, deleting all `invoice_items` and resetting `grand_total` to `"0.00"` on partial updates. It also allowed editing invoices that already had recorded payments (`paid_amount > 0`, `PAID`, `PARTIALLY_PAID`, `CLOSED`).
- **Files Changed**: [invoiceService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/invoiceService.ts)
- **Fix**: Blocked editing when `status` is `CANCELLED | PAID | PARTIALLY_PAID | CLOSED` or `paid_amount > 0`. Preserved existing `invoice_items` when `input.items === undefined` and rejected empty `[]` item arrays.
- **Verification**: `tests/qa_phase5_6_finance_inventory.test.ts` Test 3 proves partial updates preserve items/totals and paid/partially-paid invoices reject edits.

---

### BUG-005 (CRITICAL) — RBAC Bypass on Purchases, Companies, Activity Logs, PATCH, and Password Change
- **Status**: **FIXED**
- **Description**:
  1. `resolveRoutePermission` in `routes.ts` checked `/purchase-orders` and `/purchase-invoices`, but actual routes use `/purchases/orders` and `/purchases/invoices`, leaving all Purchase endpoints unprotected against low-privilege roles (`VIEWER`).
  2. `POST/PUT/DELETE /companies` and `/branches`, `POST /system/lan-config`, and `POST /system/install-offline-update` fell through to `return null` (unrestricted for any logged-in employee).
  3. `/companies/:id/activity` was accessible to `VIEWER` via `reports.view`.
  4. `PATCH` requests fell through to `'view'` instead of `'edit'`.
  5. `POST /auth/change-password` did not verify `current_password`.
- **Files Changed**: [routes.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/routes.ts), [authService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/authService.ts), [api.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/renderer/services/api.ts)
- **Fix**: Mapped `/purchases` to `purchases`, company/branch/system mutations to `settings`, `/activity` to `employees.admin`, `PATCH` to `edit`, and added `AuthService.changeOwnPassword` verifying `current_password`.
- **Verification**: `tests/qa_phase3_4_auth_rbac.test.ts` (3/3 passed).

---

### BUG-006 (MEDIUM) — Non-Atomic First-Time Admin Bootstrap Race Condition
- **Status**: **FIXED**
- **Description**: `AuthService.bootstrapAdmin` checked `employees` count outside a database transaction, allowing concurrent requests on first boot to potentially create two `is_admin: true` accounts.
- **Files Changed**: [authService.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/services/authService.ts)
- **Fix**: Wrapped the employee count check and admin insert inside `this.db.transaction(...)`.
- **Verification**: `tests/qa_phase3_4_auth_rbac.test.ts` Test 1.

---

### BUG-007 (MEDIUM) — Vitest Config Picked Up `.agents/` Skill Tests & 3 Pre-Existing Test Suites Drifted
- **Status**: **FIXED (Vitest scope)** / **NEEDS REVIEW (3 legacy test files)**
- **Description**: `vitest.config.ts` had no `include` filter; `tests/lan_ui.test.ts`, `tests/lan_data_transfer.test.ts`, and `tests/security.test.ts` (one assertion) reflect pre-auth / pre-Tailscale behavior.
- **Files Changed**: [vitest.config.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/vitest.config.ts) (`include: ['tests/**/*.test.ts']`).
