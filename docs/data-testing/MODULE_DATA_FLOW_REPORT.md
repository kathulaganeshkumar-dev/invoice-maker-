# Module-to-Module Data Flow Report

**Test Suites**: [qa_phase5_6_finance_inventory.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/qa_phase5_6_finance_inventory.test.ts), [data_testing_migration_backup_e2e.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/data_testing_migration_backup_e2e.test.ts).

| Workflow | Status | Verified Cross-Module State |
|---|---|---|
| **A. Customer → Sales Invoice → Balance → Reports** | **PASS** | Invoice totals (`decimal.js`), customer `current_balance`, Dashboard KPIs, and GSTR-1 Table 12 / JSON match to `0.01` |
| **B. Supplier → Purchase Bill → Stock Inward** | **PASS** | `purchase_invoices` finalization increments `products.current_stock`, `stock_balances`, and `inventory_transactions` |
| **C. Sales → Inventory Deduction & Negative-Stock Guard** | **PASS** | Finalization deducts stock atomically; insufficient stock rolls back transaction cleanly (`DRAFT` preserved, `0` partial movements) |
| **D. Payment → Invoice Balance → Ledger** | **PASS** | Partial payment updates `paid_amount`, `balance_amount`, and customer balance; overpayment allocation rejected |
| **E. Warehouse Stock Transfer** | **PASS** | Total stock conserved (`15 + 5 = 20`); **FIXED** `BUG-003` phantom inventory overwrite on `getStockBalances()` |
