# Data Accuracy & Reconciliation Report

**Verification Scope**: UI/API response ↔ Backend calculations (`decimal.js`) ↔ SQLite database rows ↔ Exported Excel/JSON/PDF outputs.

- **Financial Precision**: `decimal.js` (`ROUND_HALF_UP`) verified across intra-state CGST/SGST (`162 + 162`), inter-state IGST (`540`), discounts, partial payments (`1000.00` paid, `1124.00` balance), and dashboard totals (`5664.00`).
- **GSTR-1 Tax Parity**: Fixed `BUG-001` (`HsnSummaryRow` property mismatch); GSTR-1 Table 12 and GSTR-1 JSON `hsn.data` now match exact invoice taxes.
- **Invoice Immutability**: Fixed `BUG-004` (`updateInvoice` partial-update item wipe & paid-invoice edit block).
- **Concurrency Consistency**:
  - 10 simultaneous invoice finalizations: `10` unique sequential numbers, `0` duplicates, exact stock deduction.
  - 50-user load test: `64/64` finalized invoices persisted with `0` duplicate numbers and `PRAGMA integrity_check = ok`.
