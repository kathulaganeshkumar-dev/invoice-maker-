# Project Architecture Review — 2026-12-07

## Observed design

- Renderer: React 18, TypeScript, Vite, Tailwind CSS, local REST client.
- Desktop: Electron main process, context-isolated and sandboxed renderer, narrow `contextBridge` preload.
- Backend: Node.js/Express REST API and server-sent events, embedded for host mode.
- Data: Knex with SQLite WAL by default and optional PostgreSQL; SQLite pool is one connection with foreign keys and a 5-second busy timeout.
- Windows packaging: `electron-builder`, NSIS installer, portable executable, and ZIP; output directory is `version 2.0`.
- Employee clients use the host HTTP API; the renderer does not directly open a remote database file.

## Architecture findings

- The implementation supports a local embedded backend and HTTP client mode. The SQLite file is intended to stay on the host disk; WAL is not multi-computer file sharing.
- LAN client startup previously allowed a local database fallback on office-server failure. The fallback was removed so a configured client cannot create local unsynchronized business records.
- PostgreSQL unavailability behavior and automatic fallback require a documented deployment decision. Do not assume PostgreSQL mode has been tested; no PostgreSQL server was available.
- At startup, the client probes the configured host and offers retry or exit. Runtime reconnection after a connection loss is surfaced through API connection state; long-running live reconnection behavior was not exercised on physical clients.
- There is no actual office server or Tailscale fleet in this environment.

## Status

Architecture source inspection: PASS. LAN/Tailscale and PostgreSQL deployment acceptance: BLOCKED. Installer runtime and upgrade acceptance: NOT TESTED.
