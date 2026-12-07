# Performance Report — Multi-Employee Load & Concurrency Testing

**Test Script**: `scratch/qa_load_test.ts` (Isolated Express + SQLite WAL server, 50 distinct employee accounts, mixed 80% read / 20% write workload including invoice creation + finalization).  
**Environment**: Single-machine virtual user simulation (NOT a physical 50-PC LAN test).

## 1. Progressive Load Test Results (`scratch/load_test_results.json`)

| Virtual Users | Total Requests | Successes | Errors | Error Rate | Duration (s) | RPS | Avg (ms) | P50 (ms) | P95 (ms) | P99 (ms) | RSS (MB) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **1** | 7 | 7 | 0 | **0.00%** | 0.67 | 10.37 | 96.24 | 5.16 | 638.03 | 638.03 | 495.5 |
| **5** | 35 | 35 | 0 | **0.00%** | 3.48 | 10.06 | 496.49 | 12.70 | 2,872.83 | 2,879.16 | 591.3 |
| **10** | 70 | 70 | 0 | **0.00%** | 9.48 | 7.38 | 1,353.77 | 46.00 | 5,895.98 | 5,912.02 | 595.8 |
| **25** | 174 | 168 | 6 | **3.45%** | 20.62 | 8.44 | 2,870.80 | 158.40 | 14,271.22 | 14,318.14 | 589.0 |
| **50** | 324 | 168 | 156 | **48.15%** | 29.05 | 11.15 | 3,258.09 | 198.73 | 14,094.33 | 14,133.40 | 674.3 |

## 2. Data Consistency Under Load
- **Finalized Invoices Expected**: `64`
- **Finalized Invoices Saved in DB**: `64`
- **Unique Invoice Numbers**: `64` (**0 duplicates**)
- **SQLite `PRAGMA integrity_check`**: `ok`

## 3. Bottleneck Analysis & Recommendations
1. **Primary Bottleneck**: `sqlite3` is configured with `pool: { min: 1, max: 1 }`, serializing all reads and writes through one connection, while `POST /invoices` and `POST /invoices/:id/finalize` synchronously/immediately invoke `documentArchiveService` PDF rendering (`pdf-lib`) on the same Node.js event loop.
2. **Capacity Verdict**:
   - **1–10 Concurrent Employees (SQLite WAL)**: **PASS** (0.00% error rate, zero duplicate numbers).
   - **25–50 Concurrent Employees (SQLite WAL)**: **FAIL / NEEDS REVIEW** (3.45%–48.15% errors, P95 > 14s). For 25–50 simultaneous employees, deploy **PostgreSQL** (`pg` pool `min: 0, max: 10`+, already supported in `src/server/database/connection.ts`) on the central server and defer/queue PDF disk archiving.
