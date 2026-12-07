# Project Architecture — Enterprise Management Software (v2.0.0)

## 1. Executive Summary
- **Application Name**: `enterprise-invoice-manager` (Product Name: `Enterprise Management`)
- **Version**: `2.0.0` (from `package.json`)
- **Git Checkpoint Branch**: `qa-release-audit` (branched from `main` at `8a6d1db`)
- **Architecture Pattern**: Desktop-first Electron shell + Embedded Express/Node.js REST & SSE Backend + React/TypeScript/Tailwind SPA + Knex.js Data Layer (SQLite WAL default, PostgreSQL supported).

## 2. System Topology Diagram

### Current Actual Implementation (Host + Remote/LAN Client)
```
+-------------------------------------------------------------------+
|               Employee Desktop Application (Electron)             |
|  - electron/main.ts (BrowserWindow, Tray, SingleInstanceLock)     |
|  - electron/preload.ts (contextBridge -> window.electronAPI)      |
|  - src/renderer/App.tsx (React 18 + Vite + Tailwind CSS)          |
+---------------------------------+---------------------------------+
                                  |
          +-----------------------+-----------------------+
          | LAN_HOST Mode (Default)                       | LAN_CLIENT Mode
          | Localhost HTTP (127.0.0.1:4200)               | LAN / Tailscale HTTP (http://<hostIp>:4200)
          v                                               v
+-------------------------------------------------------------------+
|                   Central Backend API (Express)                   |
|  - src/server/index.ts (CORS, CSP, Security Headers, SSE)         |
|  - src/server/middleware/authMiddleware.ts (Bearer Token + RBAC)  |
|  - src/server/routes.ts (~160+ REST endpoints under /api)         |
|  - src/server/services/* (Business, GST, PDF, Backup, Sync)       |
+---------------------------------+---------------------------------+
                                  |
                                  | Knex.js (Local Disk / Local PG)
                                  v
+-------------------------------------------------------------------+
|                         Central Database                          |
|  - Default: SQLite 3 in WAL mode (data/invoice_manager.sqlite3)   |
|  - Optional: PostgreSQL (pg) on local server                      |
|  - Single-writer pool (min:1, max:1) for SQLite; pool 0..10 PG    |
+-------------------------------------------------------------------+
```

## 3. Core Entry Points
1. **Desktop Shell**: `electron/main.ts` -> compiled to `dist-electron/main.js` (`package.json` `"main"`).
   - Preload bridge: `electron/preload.ts` -> `dist-electron/preload.js`.
   - LAN/Tailscale config manager: `electron/lanConfig.ts` (persists `lan-config.json` in `APP_DATA_DIR`).
2. **Backend Server**: `src/server/index.ts` -> bundled to `dist-server/index.js` via `esbuild`.
   - Serves `/api/*` routes (`src/server/routes.ts`) and static frontend (`dist/`).
   - Serves SSE real-time sync stream (`/api/sync/events`).
   - Runs automated rolling/scheduled backup intervals.
3. **Frontend UI**: `src/renderer/main.tsx` -> `src/renderer/App.tsx` -> built to `dist/` via Vite (`vite.config.ts`).
   - Communicates with backend via `src/renderer/services/api.ts`.

## 4. Build & Installer Configuration
- **Frontend Build**: `npm run build:vite` (`vite build` -> `dist/`)
- **Backend Build**: `npm run build:server` (`esbuild src/server/index.ts --bundle --platform=node --target=node20 ... --outfile=dist-server/index.js`)
- **Electron Build**: `npm run build:electron` (`tsc -p tsconfig.electron.json` -> `dist-electron/`)
- **Windows Installer**: `electron-builder --win` (`version 2.0/` output directory; NSIS, Portable, ZIP targets; `x64`; `asar: true`; `deleteAppDataOnUninstall: false`).
- **Existing Release Artifacts Observed in `version 2.0/`**:
  - `Enterprise Management Setup 2.0.0.exe` (159,198,213 bytes)
  - `Enterprise Management 2.0.0.exe` (portable, 159,002,546 bytes)
  - `Enterprise Management-2.0.0-win.zip` (208,139,180 bytes)
  - `win-unpacked/Enterprise Management.exe` (249,834,496 bytes)

## 5. Offline Integrity & Security Posture (Baseline Observations)
- Security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, strict `Content-Security-Policy`) are set in `src/server/index.ts`.
- CORS restricts browser origins to loopback (`127.0.0.1`, `localhost`, `::1`), RFC1918 private LAN IPs (`10.x`, `192.168.x`, `172.16-31.x`), and Tailscale CGNAT (`100.64.0.0/10`).
- **Baseline Build Issue Found**: `npm run typecheck` (`tsc --noEmit`) currently fails with 13 TypeScript errors across `src/server/routes.ts`, `src/server/services/documentArchiveService.ts`, and `src/server/services/reportService.ts` (including real GST/HSN summary and GSTIN validation bugs). `npm run start` (`ts-node`) fails to boot because of `routes.ts` TS2339 errors, whereas `esbuild` (`dist-server/index.js`) ignores type errors and bundles broken property accesses.
