# Data Architecture Report — Enterprise Management Software (v2.0.0)

See also: [DATA_ARCHITECTURE.md](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/docs/data-testing/DATA_ARCHITECTURE.md), [DATABASE_SCHEMA_REPORT.md](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/docs/data-testing/DATABASE_SCHEMA_REPORT.md), [API_DATA_FLOW_REPORT.md](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/docs/data-testing/API_DATA_FLOW_REPORT.md), [DATA_STORAGE_REPORT.md](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/docs/data-testing/DATA_STORAGE_REPORT.md).

## Summary of Architectural Findings
- **Centralized Server-Side DB**: Client PCs (`LAN_CLIENT`) never open the SQLite file over SMB/network share; all reads/writes traverse authenticated Express REST endpoints + SSE (`/api/sync/events`).
- **Database Engine**: SQLite 3 in WAL mode (`foreign_keys = ON`, `busy_timeout = 5000`, `synchronous = NORMAL`, `pool: min 1 / max 1`), with optional PostgreSQL (`pg`, `pool: min 0 / max 10`).
- **Critical Bottleneck Fixed**: Unchunked `.whereIn(...)` queries crashed at 50,000+ rows (`SQLITE_ERROR: too many SQL variables`); replaced with 500-ID chunking in [queryUtils.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/database/queryUtils.ts) and added 5 composite indexes in [migrations.ts](file:///c:/Users/kathu/OneDrive/Desktop/new%20invoice/src/server/database/migrations.ts).
