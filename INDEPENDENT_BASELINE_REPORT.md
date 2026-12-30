# Independent Baseline Report — 2026-12-07

## Result summary

| Check | Result | Evidence |
|---|---|---|
| Source/stack inspection | PASS | Local package, entry points, routes, migration and service source reviewed |
| TypeScript typecheck | PASS | `npm run typecheck` |
| Production build | PASS with warning | `npm run build`; large Vite main chunk warning (>500 kB) |
| Full automated suite | FAIL | 125/138 tests passed; 13 failures across LAN transfer and stale LAN UI expectations |
| Focused auth/security/offline/settings suite | PASS | 4 files, 32/32 tests |
| Finance concurrency repeat | PASS, 3 isolated repeats | `tests/qa_phase5_6_finance_inventory.test.ts`, including 10 concurrent invoice finalizations |
| Safe test data isolation | PASS | Full suite launched with temporary `APP_DATA_DIR`; two tests also corrected to isolate themselves |
| Installer install/upgrade | NOT TESTED | No isolated Windows installation lifecycle run |
| PostgreSQL, office LAN, Tailscale | BLOCKED | Required server/devices unavailable |
| 1–50 virtual-user HTTP load | PASS, limited | 182 local dashboard/customer requests, zero failures; 50-user P95 583.8 ms; see `PERFORMANCE_RESULTS.md` |

## Full-suite failures

- `tests/lan_data_transfer.test.ts`: 9 failures. Requests omit Bearer authentication and consequently receive 401; the SSE case times out.
- `tests/lan_ui.test.ts`: 4 failures. Assertions require removed “Standalone” and “Connect to Main Office PC” labels.
- `tests/qa_phase5_6_finance_inventory.test.ts`: passed in the stable-worktree full run and three isolated repeats.

The full run used `APP_DATA_DIR` under the OS temp directory; it did not target workspace `data/invoice_manager.sqlite3` or desktop AppData databases. The load harness used its own OS temporary database and removed it after the run.
