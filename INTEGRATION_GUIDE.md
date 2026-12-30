# Integration Guide — 2026-12-07

Review these focused changes in the local source before integration:

1. `electron/main.ts`: removes local backend startup from the unreachable configured-client choice; keeps retry/exit behavior.
2. `src/renderer/components/ConfigurationModal.tsx`: adds current-password field and sends both password values.
3. `src/server/routes.ts`: adds admin guards on company and branch mutations. This file also contains other worktree edits; review only the relevant guards and preserve unrelated changes.
4. `tests/auth-rbac-sync.test.ts`: covers non-admin company and branch mutation denial.
5. `tests/offline_readiness.test.ts` and `tests/security.test.ts`: make default-path DB tests self-isolating.
6. `tests/settings-backup-wipe.test.ts`: supplies the current password required by the API.

Verification performed: `npm run typecheck`, `npm run build`, focused 32-test regression set. The stable-worktree full suite finished 125/138, with the LAN API/UI test drift as the only failures. Changes here are proposals in this local copy and must be reviewed in the integration copy.

No `codex-findings.patch` was generated because other source and test changes appeared in the shared worktree, including overlapping route/auth files. A raw Git patch would mix changes that this audit did not author.
