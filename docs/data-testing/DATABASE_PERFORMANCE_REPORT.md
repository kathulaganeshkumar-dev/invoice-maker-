# Database Performance & Progressive Volume Report (1k → 100k Records)

**Script**: `scratch/data_testing/volume_benchmark.ts` (isolated SQLite 3 WAL DB + Express API).  
**Baseline**: `scratch/data_testing/volume_results_baseline.json` | **Post-Fix**: `scratch/data_testing/volume_results.json`.

## 1. Progressive Volume Results (Post-Fix)

| Stage (Records/Table) | Insert Time | `GET /customers` | `GET /customers?search=` | `GET /invoices` | `GET /reports/gst-sales` | Excel Export | RSS Memory |
|---:|---:|---:|---:|---:|---:|---:|---:|
| **1,000** | 313 ms | 55 ms (0.98 MB) | 7.5 ms | 104 ms (2.25 MB) | 94 ms | 257 ms | 522 MB |
| **10,000** | 2,378 ms | 379 ms (9.85 MB) | 23.2 ms | 1,019 ms (22.58 MB) | 935 ms | 1,800 ms | 900 MB |
| **50,000** | 9,657 ms | 2,344 ms (49.47 MB) | 144.0 ms | **5,574 ms** (113.2 MB, **was 500**) | **4,845 ms** (**was 500**) | 9,453 ms | 1,505 MB |
| **100,000** | 13,210 ms | 3,816 ms (99.01 MB) | 227.2 ms | **16,573 ms** (226.6 MB, **was 500**) | **16,444 ms** (**was 500**) | 38,554 ms | 2,105 MB |

## 2. Query Plan Optimization (`EXPLAIN QUERY PLAN` @ 100,000 rows)
- **Before**: `SEARCH invoices USING INDEX invoices_company_id_customer_id_index (company_id=?)` + `USE TEMP B-TREE FOR ORDER BY`
- **After (`idx_invoices_company_created_at`)**: `SEARCH invoices USING INDEX idx_invoices_company_created_at (company_id=?)` (temp B-tree sort eliminated).
- **SQLite Integrity**: `PRAGMA integrity_check` = `ok`.

## 3. Remaining Scaling Recommendation
- While 50k–100k records no longer crash (`500`), unpaginated `GET /customers` (99 MB) and `GET /invoices` (226 MB) still transfer large JSON payloads when `limit`/`offset` is not used by the frontend. Adding server-side pagination UI controls is recommended if a single company exceeds 10,000 active records.
