# Installer & Build Validation — Enterprise Management Software (v2.0.0)

## 1. Production Build Verification
- `npm run typecheck` (`tsc --noEmit`): **PASS** (0 errors after Phase 0–6 fixes).
- `npm run build:vite` (`vite build`): **PASS** (`dist/index.html`, `dist/assets/index-BOysHATj.js` 1,112.94 kB).
- `npm run build:server` (`esbuild`): **PASS** (`dist-server/index.js` 8.5 MB).
- `npm run build:electron` (`tsc -p tsconfig.electron.json`): **PASS** (0 errors).

## 2. Existing Release Artifact Inspection (`version 2.0/`)
- **Installer**: `Enterprise Management Setup 2.0.0.exe` (159,198,213 bytes)
- **Portable**: `Enterprise Management 2.0.0.exe` (159,002,546 bytes)
- **Unpacked**: `version 2.0/win-unpacked/Enterprise Management.exe` (249,834,496 bytes)
- **NSIS Configuration (`package.json` `"build.nsis"`)**:
  - `oneClick: false`, `perMachine: true`, `allowToChangeInstallationDirectory: true`
  - `createDesktopShortcut: "always"`, `createStartMenuShortcut: true`, `shortcutName: "Enterprise Management"`
  - `deleteAppDataOnUninstall: false` (preserves `%APPDATA%/enterprise-invoice-manager/data/` business database on uninstall/upgrade)

## 3. Installer Execution Status
- **Static Configuration & Build**: **PASS**
- **Interactive NSIS Install / Upgrade / Uninstall Execution**: **NOT TESTED** (not executed on host Windows OS to avoid modifying installed shortcuts/Program Files; recommended in a clean Windows VM/sandbox before customer distribution, followed by running `npm run package:win` into a separate release folder after final sign-off).
