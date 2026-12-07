# Dependency Audit — Enterprise Management Software (v2.0.0)

Generated from `package.json` and `npm audit --json` on 2026-12-07.

## 1. Runtime Dependencies (`package.json`)
| Package | Version Spec | Purpose |
|---|---|---|
| `react` / `react-dom` | `^18.3.1` | Frontend UI framework |
| `express` | `^4.21.2` | Backend HTTP & SSE server |
| `cors` | `^2.8.5` | Origin-restricted CORS middleware |
| `knex` | `^3.1.0` | SQL query builder & schema migrations |
| `sqlite3` | `^5.1.7` | Local SQLite database driver |
| `pg` | `^8.13.3` | PostgreSQL database driver |
| `decimal.js` | `^10.6.0` | Arbitrary-precision financial arithmetic |
| `pdf-lib` / `@pdf-lib/fontkit` | `^1.17.1` / `^1.1.1` | Vector PDF generation & font embedding |
| `tesseract.js` | `^5.1.1` | Offline OCR for letterhead analysis |
| `exceljs` | `^4.4.0` | Excel import/export & GSTR-1 workbooks |
| `csv-parse` / `csv-stringify` | `^5.6.0` / `^6.5.2` | CSV import/export |
| `multer` | `^1.4.5-lts.1` | Multipart file uploads (backups, letterheads, updates) |
| `lucide-react` | `^1.16.0` | UI icon library |
| `clsx` / `tailwind-merge` | `^2.1.1` / `^3.0.2` | CSS class utilities |
| `uuid` | `^11.1.0` | UUID generation |

## 2. Development & Build Dependencies
| Package | Version Spec | Purpose |
|---|---|---|
| `electron` | `^45.2.3` | Desktop application runtime |
| `electron-builder` | `^25.1.8` | Windows/Mac/Linux packaging & NSIS installer |
| `typescript` | `^5.8.2` | Type checking & Electron compilation |
| `vite` / `@vitejs/plugin-react` | `^6.2.1` / `^4.3.4` | Frontend bundler & dev server |
| `vitest` | `^3.0.8` | Automated test runner |
| `ts-node` | `^10.9.2` | Direct TypeScript execution |
| `tailwindcss` / `postcss` / `autoprefixer` | `^3.4.17` / `^8.5.3` / `^10.4.21` | Utility-first CSS |
| `concurrently` / `cross-env` | `^9.1.2` / `^7.0.3` | Dev script orchestration |

## 3. `npm audit` Summary
**Total Vulnerabilities**: **32** (`2 low`, `15 moderate`, `11 high`, `4 critical`)

### Notable Findings
1. **Critical — `tar <= 8.0.1`** (transitive via `electron-builder`, `sqlite3` / `node-gyp`): Arbitrary file overwrite / path traversal / symlink poisoning advisories. *Impact*: Build-time / `node-gyp` tooling, not exposed at runtime in the packaged app unless `tar` is invoked on untrusted archives.
2. **Critical — `tinypool <= 2.1.1`** (transitive via `vitest`): Prototype pollution -> RCE in worker options. *Impact*: Dev/test-only dependency.
3. **Critical — `cross-spawn 7.0.0 - 7.1.0`**: Windows batch/command injection advisory. Fixable without breaking changes via `npm audit fix`.
4. **High — `builder-util-runtime < 9.7.0`** (via `electron-builder`): Credential leak on cross-origin redirect in `electron-updater`. *Impact*: Dev/packaging dependency.
5. **Moderate — `csv-parse < 7.0.2`** (runtime dependency): Prototype replacement via columns path. *Impact*: Relevant if untrusted CSV files are parsed with dynamic column configs; requires review of `importExportService.ts`.
6. **Moderate — `uuid < 11.1.1`** (nested under `exceljs/node_modules/uuid`): Buffer bounds check in v3/v5/v6 when `buf` is provided.
7. **Moderate — `@vitest/mocker <= 4.1.11`** (via `vitest`): Dev/test-only.

## 4. Recommendations
- Do NOT run `npm audit fix --force` blindly (it would jump `electron-builder` to v26 and `vitest` to v5, risking breaking changes).
- Review `csv-parse` usage in `src/server/services/importExportService.ts` to ensure `columns` option is strictly validated/whitelisted.
- Keep `cross-spawn` patched if running `npm audit fix` selectively, and document build-time-only advisories (`tar`, `tinypool`, `@vitest/mocker`).
