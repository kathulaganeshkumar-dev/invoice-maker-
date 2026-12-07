# Known Limitations — Data & Performance Testing

1. **Physical Multi-PC LAN & Tailscale**: **BLOCKED** — Only one Windows computer was available; simulated virtual users do not replace multi-machine LAN/Tailscale hardware tests.
2. **SQLite 25–50 Concurrent User Ceiling**: SQLite WAL (`pool: min 1, max 1`) saturates at 25–50 simultaneous write-heavy users (`3.45%`–`48.15%` errors). Use PostgreSQL on the central office server for 25–50 employees.
3. **Unpaginated Frontend List Endpoints**: `GET /customers`, `GET /invoices`, etc. return full arrays when no pagination is requested (99–226 MB at 100,000 records).
4. **PDF Import**: Not supported for transactional records (only letterhead OCR).
