# Virtual-User Performance Results — 2026-12-07

Ran `scripts/audit-load-test.ts` against an embedded Express server and a fresh temporary SQLite database. Each virtual user performed a dashboard GET followed by a customer-create POST. Each tier ran concurrently; tiers were 1, 5, 10, 25, and 50 users.

| Virtual users | Requests | Failures | Tier duration | Throughput | P95 | P99 | Max |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 2 | 0 | 37.0 ms | 54.0 req/s | 23.8 ms | 23.8 ms | 23.8 ms |
| 5 | 10 | 0 | 108.2 ms | 92.4 req/s | 71.7 ms | 71.7 ms | 71.7 ms |
| 10 | 20 | 0 | 192.8 ms | 103.7 req/s | 127.6 ms | 130.9 ms | 130.9 ms |
| 25 | 50 | 0 | 419.8 ms | 119.1 req/s | 276.2 ms | 283.5 ms | 283.5 ms |
| 50 | 100 | 0 | 831.5 ms | 120.3 req/s | 583.8 ms | 596.6 ms | 599.3 ms |

The recorded run observed about 3.2 CPU seconds and 505 MB process RSS. These process-wide values include Node and TypeScript runtime overhead; they are not isolated server measurements. SQLite lock wait time was not measured directly.

## Limits

All virtual users shared one administrator token, one Node process, and loopback networking. This did not test distinct employee logins, LAN/Tailscale latency, sustained traffic, report-heavy workloads, database lock time, or 50 physical computers. It is a smoke-load benchmark, not release capacity certification. A separate finance suite exercised 10 concurrent invoice finalizations and passed in three isolated repeats, though one full-suite run had an inconsistent stock assertion.
