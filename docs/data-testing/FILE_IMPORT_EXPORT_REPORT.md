# File Import & Export Report

**Test Suite**: [data_testing_import_export_transfer.test.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/tests/data_testing_import_export_transfer.test.ts).

| Format / Feature | Status | Evidence |
|---|---|---|
| **Excel (`.xlsx`) Import (1,000 rows)** | **PASS** | `1,000` customers imported cleanly with `0` errors via `ImportExportService.importFromFile` |
| **Excel (`.xlsx`) Export** | **PASS** | Valid `.xlsx` buffer generated; formula injection (`=CMD(...)`) neutralized via `sanitizeCellValue` (CWE-1236) |
| **CSV (`.csv`) UTF-8 BOM + Indian Unicode** | **PASS** | `\uFEFF` BOM stripped, quoted commas & Devanagari (`वरुण सिस्टम्स, प्रा. लि.`) imported accurately |
| **PDF Invoice Export** | **PASS** | `/api/companies/:id/invoices/:id/pdf` returns valid `%PDF-` vector document |
| **Corrupt / Empty File Rejection** | **PASS** | Corrupt `.xlsx` and empty `0`-byte `.csv` rejected with errors without corrupting DB |
| **Transactional PDF Import** | **NOT SUPPORTED** | PDF import is only for letterhead OCR (`letterheadService.ts`), not transactional data import |
