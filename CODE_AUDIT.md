# Independent Code Audit — 2026-12-07

## Scope and evidence

Inspected the local source, `package.json`, Electron entry points, Express router, database connection and migrations, services, test inventory, and packaging configuration. Ran the full Vitest suite with `APP_DATA_DIR` set to a temporary directory, focused auth/security/password tests, TypeScript typecheck, production build, and an isolated 1–50 virtual-user HTTP run. No GitHub, remote repository, Tailscale device, or live office server was accessed.

The shared worktree gained additional modified source and QA files during this audit. I left those unrelated edits in place. The reports distinguish the directly verified findings from broader current-worktree changes; a single patch file is omitted to avoid bundling unrelated diffs.

## Confirmed findings

| ID | Severity | Area | Finding | Status |
|---|---|---|---|---|
| C-01 | P1 | Backend authorization | Company and branch create/update/default endpoints lacked route-level admin checks; the route-wide permission resolver returned no permission for some of those paths. Added `requireAdmin` to company and branch mutations. Added employee-token regression coverage. | FIXED; focused API test passes |
| C-02 | P1 | LAN client integrity | When a configured LAN client could not reach the office server at startup, Electron offered “Open Offline” and started a separate local backend/database. This could make unsynchronized writes look successful. Removed this path; clients can retry or exit. | FIXED in source; build passes; no physical LAN test |
| C-03 | P2 | Password change UI | Settings supplied only a new password although the authenticated API requires the current password. Added current-password input and passes both values to the API. | FIXED; settings API regression passes; build passes |
| C-04 | P2 | Test safety | Offline-readiness and security tests initialized the default SQLite path. Their `APPDATA` setup did not isolate this code’s `APP_DATA_DIR` resolver. Tests now use temporary data directories. | FIXED; verified temp database paths in test output |
| C-05 | P2 | Test suite drift | LAN transfer tests still send requests without Bearer tokens; UI assertions expect removed setup labels. These tests produce 401s/timeouts and stale string failures against current source. | FAIL; tests need updating to current auth/UI behavior |
| C-06 | P1 | Inventory integrity | A zero-quantity warehouse row must not be repopulated from `products.current_stock`, which aggregates stock across warehouses. Current `InventoryService` preserves the zero row. The finance regression passed three isolated reruns and passed in the stable-worktree full run. | FIX PRESENT IN CURRENT WORKTREE; regression passes |

## Other checks

- `npm run typecheck`: PASS after local changes.
- `npm run build`: PASS. Vite reports the main JavaScript chunk is about 1.11 MB minified, above its 500 kB advisory threshold.
- Stable-worktree full test run: 125/138 passed; 13 failed in 2 files (9 LAN transfer requests lacking Bearer authentication, including the SSE timeout; 4 stale LAN UI text assertions). Finance/inventory and disconnect/recovery suites passed.
- Focused auth, security, offline-readiness, and settings/password run: 32/32 passed.
- Isolated HTTP load: 1, 5, 10, 25, and 50 virtual users; 0 request failures in 182 requests; at 50 users P95 was 583.8 ms and P99 was 596.6 ms. This benchmark uses a small local workload and is not equivalent to physical workstations.
- Network API behavior is covered by local integration tests only. Installer installation/upgrade, PostgreSQL, office LAN, and real Tailscale were not tested.

## Delivery recommendation

Do not label the current release fully audited. Update stale LAN tests, expand the light 1–50-user benchmark to longer mixed invoice workloads, and validate installer upgrade/data preservation in an isolated Windows environment.
