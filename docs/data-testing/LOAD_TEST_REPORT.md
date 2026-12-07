# Load Test Report — Simultaneous Virtual Employees (1 → 50)

**Script**: `scratch/qa_load_test.ts` | **Results**: `scratch/load_test_results.json`.  
*Note: Simulated virtual users on a single Windows PC — NOT a physical 50-PC LAN test.*

| Virtual Users | Total Requests | Successes | Errors | Error Rate | RPS | P50 (ms) | P95 (ms) | P99 (ms) |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| **1** | 7 | 7 | 0 | **0.00%** | 10.37 | 5.16 | 638.03 | 638.03 |
| **5** | 35 | 35 | 0 | **0.00%** | 10.06 | 12.70 | 2,872.83 | 2,879.16 |
| **10** | 70 | 70 | 0 | **0.00%** | 7.38 | 46.00 | 5,895.98 | 5,912.02 |
| **25** | 174 | 168 | 6 | **3.45%** | 8.44 | 158.40 | 14,271.22 | 14,318.14 |
| **50** | 324 | 168 | 156 | **48.15%** | 11.15 | 198.73 | 14,094.33 | 14,133.40 |

- **Data Consistency**: `64/64` finalized invoices saved, `0` duplicate invoice numbers, `PRAGMA integrity_check = ok`.
- **Verdict**: **PASS** for 1–10 concurrent users on SQLite WAL; **NEEDS REVIEW** for 25–50 concurrent users (deploy PostgreSQL on the central server and defer synchronous PDF archiving).
