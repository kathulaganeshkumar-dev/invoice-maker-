# Verified Fixes — 2026-12-07

| Fix | Files | Verification | Status |
|---|---|---|---|
| Require admin for company/branch mutations | `src/server/routes.ts`, `tests/auth-rbac-sync.test.ts` | Focused auth/RBAC suite; non-admin company create/update/branch create denied | FIXED |
| Collect current password in Settings | `src/renderer/components/ConfigurationModal.tsx` | Typecheck, build, settings/password API integration test | FIXED |
| Require current password in change request | Current local API/service implementation | Settings test submits current and new password and verifies relogin | PASS in current workspace |
| Prevent local client database fallback when host is offline | `electron/main.ts` | TypeScript Electron build; source path now retries/exits | FIXED; physical network test blocked |
| Isolate DB in offline and security tests | `tests/offline_readiness.test.ts`, `tests/security.test.ts` | Confirmed log paths in temporary directories; focused tests pass | FIXED |
| Keep LAN default test aligned with `LAN_HOST` | `tests/security.test.ts` | Security suite passes | FIXED |
| Preserve zero stock in an individual warehouse | Current `src/server/services/inventoryService.ts` worktree change | Finance/inventory regression passed 3 isolated runs and in the stable-worktree full suite | Present and regression-verified; worktree change attribution needs review |

The local worktree contains additional modified source files and QA tests beyond the edits above. This document does not attribute those independent local diffs to Codex.
