# Module Inventory Review — 2026-12-07

Inventory discovered from `src/renderer/views`, `src/renderer/components`, `src/server/routes.ts`, and `src/server/services`.

| Module | Source coverage | Automated evidence in this run | Status |
|---|---|---|---|
| First-time admin setup, login, employee sessions | `LoginScreen`, auth routes/service | Auth/RBAC integration tests | PASS, focused |
| Company and branch management | `CompanyBranchModal`, company routes/service | Added non-admin mutation checks | FIXED / PASS |
| Dashboard and reports/GST | Dashboard and Reports views; report service | Finance/GST integration tests | PASS in regression suite |
| Invoices and quotations | Invoice/quotation views and services, PDF engine | Integration, invoice/quotation, finance tests | PASS in focused paths; full-suite finance concurrency needs review |
| Customers and suppliers | Master-data views/service | Integration/security tests | PASS in tested flows |
| Products, purchases, inventory | Product, purchase, inventory views/services | Finance/inventory tests | PASS in finance regression; current source preserves sold-out warehouse balances |
| Payments and allocations | Payments view/service | Finance/integration tests | PASS in tested flows |
| Employees, permissions, workstation settings | Employee and configuration views; auth middleware/routes | Auth/RBAC integration tests | PASS in tested cases |
| Letterheads, OCR, PDF/printing | Letterhead view/service, PDF engine | Offline and PDF integration tests | PASS in tested paths |
| Import/export | Import/export view/service | Formula-injection and integration tests | PASS in tested paths |
| Backup/restore | Backup view/service | Full backup/restore and retention tests | PASS in tested paths |
| LAN setup, connection/recovery | Configuration modal, Electron LAN config, API | Existing LAN tests are stale; no physical client | FAIL / BLOCKED |
| Installer lifecycle | Electron Builder config | Static configuration inspection only | NOT TESTED |

This is a source/test inventory, not a claim that every screen control, filter, dropdown, or user workflow was manually exercised.
