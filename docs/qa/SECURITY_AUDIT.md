# Security Audit — Enterprise Management Software (v2.0.0)

**Methodology**: OWASP Web Security Testing Guide (WSTG) principles + Static Code & Dependency Review + Live API Security Suite (`tests/qa_phase3_4_auth_rbac.test.ts`, `tests/qa_phase7_8_db_api_security.test.ts`).

| Control Area | Status | Evidence / Notes |
|---|---|---|
| **Password Storage** | **PASS** | `crypto.scryptSync` (`N=16384, r=8, p=1`, 16-byte random salt, 64-byte key) + `crypto.timingSafeEqual`. `password_hash` is stripped from all API responses. |
| **Session Management** | **PASS** | 256-bit random tokens stored as SHA-256 hashes in `employee_sessions`; 12h TTL; immediate revocation on logout, disable, or password change. |
| **Brute-Force Protection** | **PASS** | 5 failed login attempts trigger 15-minute lockout (`429 Too Many Requests`), plus Express rate limiters on login, PIN, upload, and DB test routes. |
| **Role-Based Access Control (RBAC)** | **FIXED** | Fixed critical bypasses on `/purchases/*`, `/companies/*` mutations, `/activity`, `PATCH` routes, and `/auth/change-password` (`current_password` now required). Verified across `ADMIN`, `BILLING`, `WAREHOUSE`, `VIEWER`. |
| **Cross-Company Data Isolation** | **PASS** | Verified Company B cannot read or delete Company A invoices/customers (`404`). |
| **SQL Injection** | **PASS** | Knex parameterized queries block `' OR 1=1 --` payloads in search endpoints. |
| **CORS & HTTP Security Headers** | **PASS** | Restricted to loopback, RFC1918 LAN, and Tailscale `100.64.0.0/10` origins. `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, strict CSP. |
| **Electron Sandbox & IPC** | **PASS** | `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` in `electron/main.ts`; typed `contextBridge` in `electron/preload.ts`. |
| **Secret Scrubbing** | **PASS** | `/api/settings` strips `admin_pin_hash` and masks `pg_password`; `/api/employees` omits `password_hash`. |
| **Dependency Vulnerabilities** | **NEEDS REVIEW** | `npm audit` reports 32 advisories (4 critical, 11 high, 15 moderate, 2 low). Criticals (`tar`, `tinypool`) are build/test-only. `csv-parse < 7.0.2` (moderate) is in `dependencies` but `importExportService.ts` does not expose its dynamic `columns` path. |
