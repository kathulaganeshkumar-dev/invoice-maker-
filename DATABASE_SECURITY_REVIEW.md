# Database and Security Review — 2026-12-07

## Database observations

- SQLite database path resolves under `APP_DATA_DIR` (or workspace `data/` outside Electron); installed and development Electron modes set per-user data directories.
- SQLite initialization enables foreign keys, WAL, `busy_timeout=5000`, and `synchronous=NORMAL`; Knex pool is single-connection.
- PostgreSQL is supported by Knex with a pool up to 10. No PostgreSQL instance or concurrent multi-host test was available.
- Migration source creates company-scoped indexes and foreign keys for core business tables. Some child tables inherit company scope through their parent rather than storing `company_id` directly; audit log company IDs are not declared as a foreign key.
- Backup/restore tests use isolated temporary databases and passed in the full suite.
- SQLite WAL must remain on host-local storage; do not share the database file over SMB.

## Security observations

- Protected API routes follow a Bearer-session gate. Central route permission resolution and route-specific middleware enforce roles; company/branch mutation routes now also require admin privileges.
- Password changes verify the current password in the API service; Settings now collects and sends it.
- Input/path protection, export formula escaping, company isolation, negative stock, and backup credential-scrubbing tests passed in focused or full test runs.
- Client outage no longer offers local database mode in Electron startup.
- Public bootstrap is guarded by first-employee existence checks in current source; a concurrent duplicate-bootstrap integration test should remain part of release acceptance.
- `docs/qa/DEPENDENCY_AUDIT.md` contains an earlier npm audit summary (32 advisories). This run did not query the package registry; the advisory list and current fix availability remain NEEDS REVIEW.

## API/security limits

Unauthenticated access was checked by local auth integration tests; a full per-route method/payload/SQL-injection matrix was not completed. Rate limits are in-process and do not represent a distributed multi-host throttle. No penetration test or real Tailscale boundary test was performed.
