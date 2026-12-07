# Known Limitations — Enterprise Management Software (v2.0.0)

1. **SQLite Concurrency Ceiling (1–10 Concurrent Users)**:
   - SQLite WAL with `pool: { min: 1, max: 1 }` handles 1–10 simultaneous employees with 0.00% error rate, but exhibits 3.45%–48.15% errors and >14s P95 latency under 25–50 simultaneous virtual users. For 25–50 employees, PostgreSQL must be configured on the central server.
2. **Physical Office LAN & Tailscale Multi-PC Hardware**:
   - **BLOCKED / NOT TESTED** on physical multi-machine hardware (single-computer test environment). Tailscale ACL/Grants, Windows Firewall port 4200 rules, and cross-subnet reconnection require verification when the central server is provisioned.
3. **Interactive Browser UI & Electron Installer Execution**:
   - **BLOCKED / NOT TESTED**: Automated Chrome UI click-through was blocked because Chrome remote debugging (`DevToolsActivePort`) was unavailable; interactive NSIS installer/uninstaller execution on Program Files was not run on the host OS.
4. **Legacy Pre-Auth Test Drift**:
   - Three pre-existing test files (`tests/lan_ui.test.ts`, `tests/lan_data_transfer.test.ts`, `tests/security.test.ts` — 14 assertions total) reflect pre-auth / pre-Tailscale behavior and require updating if kept in CI.
5. **Audit Dependency Advisories**:
   - `npm audit` reports 32 advisories (mostly build/test-time `tar`, `tinypool`, `electron-builder`). Runtime `csv-parse < 7.0.2` is not exposed via the vulnerable `columns` path in `importExportService.ts`.
