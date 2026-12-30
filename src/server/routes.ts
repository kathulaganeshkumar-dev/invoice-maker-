// src/server/routes.ts - Complete REST API Routes with Express 5 param handling
import { Router, Request, Response } from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import multer from 'multer';
import knex, { Knex } from 'knex';
import { CompanyService } from './services/companyService';
import { MasterDataService } from './services/masterDataService';
import { InvoiceService } from './services/invoiceService';
import { QuotationService } from './services/quotationService';
import { PurchaseService } from './services/purchaseService';
import { InventoryService } from './services/inventoryService';
import { PaymentService } from './services/paymentService';
import { ReportService } from './services/reportService';
import { LetterheadService } from './services/letterheadService';
import { ImportExportService } from './services/importExportService';
import { BackupRestoreService } from './services/backupRestoreService';
import { PdfEngine } from './services/pdfEngine';
import { NumberingService } from './services/numberingService';
import { applySoftwareIconToDesktop } from './services/softwareIconService';
import {
  broadcastDataChange,
  notifySessionRevoked,
  getConnectedEmployeeIds,
  getConnectedSessionIds,
} from './events';
import { AuthService } from './services/authService';
import { ServerConfigService } from './services/serverConfigService';
import { createAuthMiddleware, extractBearerToken } from './middleware/authMiddleware';
import { AppModuleKey, PermissionAction } from '../shared/types';
import {
  WorkstationService,
  MENU_CATALOG,
  PRESET_PERMISSIONS,
  MenuId,
  sanitizeDeviceId,
  sanitizeDeviceName,
} from './services/workstationService';
import {
  validateSafeLocalSaveDir,
  sanitizeFilenameSegment,
  writePdfToSafeLocalDir,
  writeExportFileToSafeLocalDir,
  isLoopbackRequest,
  validateSafeDatabaseHost,
  createSimpleRateLimiter,
} from './services/pathSecurity';

import { DiagnosticsService } from './services/diagnosticsService';
import { getTailscaleStatus, connectTailscale, switchTailscaleAccount } from './services/tailscaleService';
import { ActivityService } from './services/activityService';
import { DocumentArchiveService } from './services/documentArchiveService';
import { getActiveDbConfig, switchDatabase, getDefaultDataDir, getDefaultSqlitePath } from './database/connection';
import { assertDiskSpace } from './services/diskSpaceGuard';
import { runMigrations } from './database/migrations';

export function createApiRouter(db: Knex): Router {
  const router = Router();

  const companyService = new CompanyService(db);
  const masterDataService = new MasterDataService(db);
  const invoiceService = new InvoiceService(db);
  const quotationService = new QuotationService(db, invoiceService);
  const purchaseService = new PurchaseService(db);
  const inventoryService = new InventoryService(db);
  const paymentService = new PaymentService(db);
  const reportService = new ReportService(db);
  const letterheadService = new LetterheadService(db);
  const importExportService = new ImportExportService(db, masterDataService, purchaseService, paymentService);
  const backupRestoreService = new BackupRestoreService(db);
  const workstationService = new WorkstationService(db);
  const diagnosticsService = new DiagnosticsService(db);
  const activityService = new ActivityService(db);
  const authService = new AuthService(db);
  const serverConfigService = new ServerConfigService(db);
  const { requireAuth, requireAdmin } = createAuthMiddleware(authService);
  const documentArchiveService = new DocumentArchiveService(
    db,
    companyService,
    invoiceService,
    quotationService,
    letterheadService
  );
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024 },
  });

  // Unlimited disk-backed upload for database backups (no file size limit)
  const backupUpload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => cb(null, os.tmpdir()),
      filename: (_req, file, cb) => {
        const safe = path.basename(file.originalname || 'backup.sqlite3').replace(/[^A-Za-z0-9._-]/g, '_');
        cb(null, `eim_upload_${Date.now()}_${safe}`);
      },
    }),
  });

  const getParams = (req: Request): Record<string, string> => req.params as any;

  const adminRateLimiter = createSimpleRateLimiter({
    windowMs: 60 * 1000,
    max: 1000,
    message: 'Too many administrative requests. Please wait a moment and try again.',
  });
  const pinRateLimiter = createSimpleRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many PIN verification attempts. Please wait 15 minutes and try again.',
  });
  const dbTestRateLimiter = createSimpleRateLimiter({
    windowMs: 60 * 1000,
    max: 10,
    message: 'Too many database connection tests. Please wait a moment and try again.',
  });
  const uploadRateLimiter = createSimpleRateLimiter({
    windowMs: 60 * 1000,
    max: 30,
    message: 'Too many file uploads. Please wait a moment and try again.',
  });

  const sanitizeAppSettings = (settings: any) => {
    if (!settings) return settings;
    const { pg_password, admin_pin_hash, ...safe } = settings;
    return {
      ...safe,
      pg_password: '',
      has_pg_password: Boolean(pg_password && String(pg_password).length > 0),
      has_admin_pin: Boolean(admin_pin_hash && String(admin_pin_hash).length > 0),
    };
  };

  const getRequestDeviceMeta = (req: Request) => {
    const rawId = String(req.headers['x-eim-device-id'] || '').trim();
    const rawName = String(req.headers['x-eim-device-name'] || '').trim();
    const isLocal = isLoopbackRequest(req);
    const remoteIp = req.socket?.remoteAddress || req.ip || '';
    // Always trust server-verified employee identity over frontend headers
    const verifiedName = req.authUser?.fullName;
    const effectiveName = verifiedName || rawName;
    return {
      deviceId: sanitizeDeviceId(req.authUser?.deviceId || rawId) || (isLocal ? 'local-host-pc' : ''),
      deviceName: sanitizeDeviceName(effectiveName, isLocal ? 'Host Admin' : `Employee PC (${remoteIp || 'LAN'})`),
      staffName: verifiedName ? sanitizeDeviceName(verifiedName, '') : undefined,
      employeeId: req.authUser?.employeeId,
      remoteIp,
      isLocal,
    };
  };

  const requireAdminAuthorization = async (req: Request, res: Response): Promise<boolean> => {
    if (req.authUser?.isCentralHost || req.authUser?.isAdmin || req.authUser?.permissions?.employees?.admin) {
      return true;
    }
    res.status(403).json({ error: 'Administrator privileges are required for this operation.' });
    return false;
  };

  const requireAdminReadAuthorization = async (req: Request, res: Response): Promise<boolean> => {
    if (
      req.authUser?.isCentralHost ||
      req.authUser?.isAdmin ||
      req.authUser?.permissions?.employees?.admin ||
      req.authUser?.permissions?.settings?.view
    ) {
      return true;
    }
    res.status(403).json({ error: 'Administrator access required.' });
    return false;
  };

  const isHostOrAdmin = async (req: Request): Promise<boolean> => {
    return Boolean(req.authUser?.isCentralHost || req.authUser?.isAdmin || req.authUser?.permissions?.employees?.admin);
  };

  const requireMenuAccess = (menuId: MenuId | MenuId[]) => {
    const ids = Array.isArray(menuId) ? menuId : [menuId];
    return async (req: Request, res: Response, next: any) => {
      try {
        if (!req.authUser) {
          return res.status(401).json({ error: 'Authentication required.', code: 'AUTH_REQUIRED' });
        }
        if (req.authUser.isCentralHost || req.authUser.isAdmin) return next();

        const menuToModule = (m: MenuId): AppModuleKey => {
          if (m === 'invoices' || m === 'invoices_other' || m === 'payments') return 'invoices';
          if (m === 'quotations') return 'quotations';
          if (m === 'customers') return 'customers';
          if (m === 'suppliers') return 'suppliers';
          if (m === 'products') return 'products';
          if (m === 'purchases') return 'purchases';
          if (m === 'inventory') return 'inventory';
          if (m === 'reports' || m === 'work_summary') return 'reports';
          if (m === 'backup_restore') return 'backup_restore';
          if (m === 'terms_library' || m === 'letterheads' || m === 'import_export') return 'settings';
          return 'dashboard';
        };

        const action: PermissionAction =
          req.method === 'DELETE' ? 'delete' : req.method === 'PUT' ? 'edit' : req.method === 'POST' ? 'create' : 'view';

        const allowed = ids.some((id) => Boolean(req.authUser?.permissions?.[menuToModule(id)]?.[action]));
        if (allowed) return next();

        return res.status(403).json({
          error: `Access denied: missing "${action}" permission for ${ids.join(' / ')}.`,
        });
      } catch {
        return res.status(403).json({
          error: 'Access denied due to authorization verification failure.',
        });
      }
    };
  };

  const sendInternalError = (res: Response, err: any, fallback = 'An internal server error occurred.') => {
    console.error('[API Error]', err);
    return res.status(500).json({ error: fallback });
  };

  // ===================== PUBLIC AUTHENTICATION ENDPOINTS =====================
  const loginRateLimiter = createSimpleRateLimiter({
    windowMs: 60 * 1000,
    max: 25,
    message: 'Too many login attempts from this network address. Please wait a minute and try again.',
  });

  router.get('/auth/bootstrap-status', async (_req: Request, res: Response) => {
    try {
      const needsBootstrap = await authService.needsBootstrap();
      res.json({ needsBootstrap });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to check host bootstrap status.');
    }
  });

  // Public non-secret server connection profile for employee fleet auto-configuration
  router.get('/server-config/public', async (_req: Request, res: Response) => {
    try {
      const config = await serverConfigService.getPublicConfig();
      const network = serverConfigService.detectNetworkInterfaces();
      res.json({ config, network });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load server connection profile.');
    }
  });

  // Local Tailscale VPN status & one-click connect (available on host or for authenticated Admins)
  const canAccessTailscaleControl = async (req: Request): Promise<boolean> => {
    if (isLoopbackRequest(req)) return true;
    const token = extractBearerToken(req);
    if (!token) return false;
    const user = await authService.validateSessionToken(token).catch(() => null);
    return Boolean(user?.isCentralHost || user?.isAdmin);
  };

  router.get('/system/tailscale/status', async (req: Request, res: Response) => {
    if (!(await canAccessTailscaleControl(req))) {
      return res.status(403).json({ error: 'Tailscale status can only be checked from the host machine or by an Administrator.' });
    }
    try {
      const status = await getTailscaleStatus();
      res.json(status);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to check Tailscale status.');
    }
  });

  router.post('/system/tailscale/connect', adminRateLimiter, async (req: Request, res: Response) => {
    if (!(await canAccessTailscaleControl(req))) {
      return res.status(403).json({ error: 'Tailscale connection can only be triggered from the host machine or by an Administrator.' });
    }
    try {
      const result = await connectTailscale();
      res.json(result);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to connect Tailscale.');
    }
  });

  router.post('/system/tailscale/switch-account', adminRateLimiter, async (req: Request, res: Response) => {
    if (!(await canAccessTailscaleControl(req))) {
      return res.status(403).json({ error: 'Tailscale account switching can only be triggered from the host machine or by an Administrator.' });
    }
    try {
      const result = await switchTailscaleAccount();
      res.json(result);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to switch Tailscale account.');
    }
  });

  router.post('/auth/bootstrap-admin', loginRateLimiter, async (req: Request, res: Response) => {
    try {
      const meta = getRequestDeviceMeta(req);
      const result = await authService.bootstrapAdmin({
        full_name: req.body?.full_name,
        employee_code: req.body?.employee_code,
        username: req.body?.username,
        password: req.body?.password,
        designation: req.body?.designation,
        device_id: req.body?.device_id || meta.deviceId || 'HOST_LOCAL',
        device_name: req.body?.device_name || meta.deviceName || 'Host Server',
        ip_address: meta.remoteIp,
        user_agent: String(req.headers['user-agent'] || ''),
      });
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Could not create host administrator account.' });
    }
  });

  router.post(
    '/auth/bootstrap-with-backup',
    loginRateLimiter,
    backupUpload.single('file'),
    async (req: Request, res: Response) => {
      const uploaded = req.file;
      try {
        const needsBootstrap = await authService.needsBootstrap();
        if (!needsBootstrap) {
          return res.status(403).json({
            error: 'Host administrator account already exists. Backup restore during setup is only allowed on initial host creation.',
          });
        }
        if (!uploaded) {
          return res.status(400).json({ error: 'Please select a valid .sqlite3 backup file.' });
        }
        const fullName = String(req.body?.full_name || '').trim();
        const employeeCode = String(req.body?.employee_code || '').trim();
        const username = String(req.body?.username || '').trim();
        const password = String(req.body?.password || '');
        if (!fullName || !employeeCode || !username) {
          return res.status(400).json({ error: 'Full Name, Employee ID, and Username are required.' });
        }
        if (password.length < 6) {
          return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
        }

        const summary = uploaded.path
          ? await backupRestoreService.restoreFromUploadedPath(uploaded.path, uploaded.originalname, {
              mode: 'FULL_REPLACE',
            })
          : await backupRestoreService.restoreFromUploadedFile(uploaded.buffer, uploaded.originalname, {
              mode: 'FULL_REPLACE',
            });

        const meta = getRequestDeviceMeta(req);
        const result = await authService.ensureCentralHostAfterBackupRestore({
          full_name: fullName,
          employee_code: employeeCode,
          username,
          password,
          designation: req.body?.designation || 'Central Host',
          device_id: req.body?.device_id || meta.deviceId || 'HOST_LOCAL',
          device_name: req.body?.device_name || meta.deviceName || 'Host Server',
          ip_address: meta.remoteIp,
          user_agent: String(req.headers['user-agent'] || ''),
        });

        res.status(201).json({ ...result, restoreSummary: summary });
      } catch (err: any) {
        res.status(400).json({ error: err.message || 'Could not restore backup and create Central Host account.' });
      } finally {
        if (uploaded?.path && fs.existsSync(uploaded.path)) {
          try {
            fs.unlinkSync(uploaded.path);
          } catch {
            // ignore
          }
        }
      }
    }
  );

  router.post('/auth/login', loginRateLimiter, async (req: Request, res: Response) => {
    try {
      const meta = getRequestDeviceMeta(req);
      const result = await authService.login({
        username: req.body?.username,
        password: req.body?.password,
        device_id: req.body?.device_id || meta.deviceId || 'desktop-client',
        device_name: req.body?.device_name || meta.deviceName || 'Employee PC',
        ip_address: meta.remoteIp,
        user_agent: String(req.headers['user-agent'] || ''),
      });
      res.json(result);
    } catch (err: any) {
      const msg = err?.message || 'Authentication failed.';
      const status = msg.includes('locked') ? 429 : msg.includes('inactive') || msg.includes('revoked') || msg.includes('disabled') ? 403 : 401;
      res.status(status).json({ error: msg });
    }
  });

  // ===================== MANDATORY AUTHENTICATION & RBAC GATE =====================
  // Every route below this line requires a valid, active, unrevoked employee session.
  router.use(requireAuth);

  // Central Server-Side RBAC & Idempotency Enforcement
  const resolveRoutePermission = (req: Request): { modules: AppModuleKey[]; action: PermissionAction } | null => {
    const p = req.path.toLowerCase();
    const m = req.method.toUpperCase();

    // Session / sync / workspace bootstrap read-only endpoints allowed for any authenticated user
    if (p.startsWith('/auth/') || p.startsWith('/sync/') || (m === 'GET' && p.startsWith('/export/template/'))) return null;
    if (m === 'GET' && (p === '/companies' || /^\/companies\/[^/]+$/.test(p) || /^\/companies\/[^/]+\/branches$/.test(p) || p === '/database/mode' || p === '/system/version' || p === '/system/lan-config')) {
      return null;
    }

    if (p.startsWith('/employees') || p.startsWith('/monitoring') || p.includes('/activity')) {
      return { modules: ['employees'], action: 'admin' };
    }
    if (p.startsWith('/backups')) {
      return { modules: ['backup_restore'], action: m === 'GET' ? 'view' : p.includes('restore') ? 'admin' : 'create' };
    }
    if (
      p === '/reset-all-data' ||
      p.startsWith('/database/switch') ||
      p.startsWith('/database/auto-sync') ||
      (m !== 'GET' && (p.startsWith('/system/lan-config') || p.startsWith('/system/install-offline-update')))
    ) {
      return { modules: ['settings'], action: 'admin' };
    }

    const action: PermissionAction =
      p.includes('/finalize') || p.includes('/convert-to-invoice') || p.includes('/approve')
        ? 'approve'
        : p.includes('/export') || p.includes('/pdf') || p.includes('/excel')
        ? 'export'
        : m === 'DELETE'
        ? 'delete'
        : m === 'PUT' || m === 'PATCH'
        ? 'edit'
        : m === 'POST'
        ? 'create'
        : 'view';

    // Check /purchases BEFORE /invoices so /purchases/invoices is authorized under purchases, not invoices!
    if (p.includes('/purchases') || p.includes('/purchase-orders') || p.includes('/purchase-invoices')) return { modules: ['purchases'], action };
    if (p.includes('/invoices')) return { modules: ['invoices'], action };
    if (p.includes('/quotations')) return { modules: ['quotations'], action };
    if (p.includes('/customers')) return { modules: ['customers', 'invoices', 'quotations'], action: m === 'GET' ? 'view' : action };
    if (p.includes('/suppliers')) return { modules: ['suppliers', 'purchases'], action: m === 'GET' ? 'view' : action };
    if (p.includes('/products') || p.includes('/categories') || p.includes('/units')) {
      return { modules: ['products', 'invoices', 'quotations', 'purchases'], action: m === 'GET' ? 'view' : action };
    }
    if (p.includes('/inventory') || p.includes('/warehouses') || p.includes('/stock')) return { modules: ['inventory', 'stock'], action };
    if (p.includes('/customer-payments') || p.includes('/supplier-payments') || p.includes('/payments')) {
      return { modules: ['invoices', 'purchases', 'reports'], action };
    }
    if (p.includes('/reports')) return { modules: ['reports'], action };
    if (p.includes('/import')) return { modules: ['settings', 'products', 'customers'], action: 'create' };
    if (p.includes('/export')) return { modules: ['reports'], action: 'export' };
    if (p.includes('/settings') || p.includes('/sequences') || p.includes('/terms-points') || p.includes('/letterheads') || p.includes('/workstations')) {
      if (m === 'GET') return null; // Allow reading company settings/templates/terms needed by invoice/quotation forms
      if (p.includes('/terms-points')) return { modules: ['settings', 'invoices', 'quotations'], action };
      return { modules: ['settings'], action };
    }
    if (m !== 'GET' && (p === '/companies' || p.startsWith('/companies/'))) {
      return { modules: ['settings'], action };
    }
    return null;
  };

  router.use(async (req: Request, res: Response, next) => {
    const user = req.authUser!;
    const reqPerm = resolveRoutePermission(req);
    if (reqPerm && !user.isCentralHost && !user.isAdmin) {
      const hasAccess = reqPerm.modules.some((mod) => Boolean(user.permissions?.[mod]?.[reqPerm.action]));
      if (!hasAccess) {
        return res.status(403).json({
          error: `Access denied: missing "${reqPerm.action}" permission for ${reqPerm.modules.join(' / ')}.`,
          code: 'FORBIDDEN',
        });
      }
    }

    // Idempotency check & sync event recording for mutating requests
    const isMutation = ['POST', 'PUT', 'DELETE'].includes(req.method.toUpperCase());
    if (isMutation && !req.path.startsWith('/auth/') && !req.path.startsWith('/sync/')) {
      const idempotencyKey = String(req.headers['x-idempotency-key'] || '').trim();
      if (idempotencyKey) {
        const existing = await db('sync_events').where({ idempotency_key: idempotencyKey }).first();
        if (existing) {
          return res.status(409).json({
            error: 'Duplicate submission blocked by idempotency protection.',
            code: 'DUPLICATE_OPERATION',
            sync_event_id: existing.id,
          });
        }
      }

      const companyMatch = req.path.match(/^\/companies\/([^/]+)/);
      const companyId = companyMatch ? companyMatch[1] : null;
      const entity = req.path.split('/').filter(Boolean).slice(companyId ? 2 : 0, companyId ? 3 : 1)[0] || 'system';
      const action = req.method.toUpperCase();

      res.on('finish', () => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          authService
            .recordSyncEvent({
              company_id: companyId,
              employee_id: user.employeeId,
              device_id: user.deviceId,
              entity,
              action,
              idempotency_key: idempotencyKey || null,
            })
            .catch(() => {});
          authService.markSessionSynced(user.sessionId, user.employeeId).catch(() => {});
        }
      });
    }
    return next();
  });

  // ===================== AUTHENTICATED SESSION, EMPLOYEE ADMIN & SYNC ROUTES =====================
  router.get('/auth/me', (req: Request, res: Response) => {
    res.json({ session: req.authUser });
  });

  router.post('/auth/logout', async (req: Request, res: Response) => {
    try {
      if (req.authUser?.sessionId) {
        await authService.logoutSession(req.authUser.sessionId);
        notifySessionRevoked({ sessionId: req.authUser.sessionId, reason: 'Logged out' });
      }
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to log out cleanly.');
    }
  });

  router.post('/auth/change-password', async (req: Request, res: Response) => {
    try {
      const currentPwd = String(req.body?.current_password || '');
      const newPwd = String(req.body?.new_password || '').trim();
      if (!currentPwd) {
        return res.status(400).json({ error: 'Current password is required.' });
      }
      if (!newPwd || newPwd.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      }
      await authService.changeOwnPassword(req.authUser!.employeeId, currentPwd, newPwd, req.authUser?.sessionId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to change password.' });
    }
  });

  router.get('/sync/events', async (req: Request, res: Response) => {
    try {
      const companyId = typeof req.query.companyId === 'string' ? req.query.companyId : undefined;
      const since = typeof req.query.since === 'string' ? req.query.since : undefined;
      const limit = Math.min(200, Math.max(1, Number(req.query.limit || 100)));
      const events = await authService.listSyncEvents(companyId, since, limit);
      if (req.authUser) {
        await authService.markSessionSynced(req.authUser.sessionId, req.authUser.employeeId);
      }
      res.json({ events, serverTime: new Date().toISOString() });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to fetch synchronization events.');
    }
  });

  router.post('/sync/ack', async (req: Request, res: Response) => {
    try {
      if (req.authUser) {
        await authService.markSessionSynced(req.authUser.sessionId, req.authUser.employeeId);
      }
      res.json({ success: true, serverTime: new Date().toISOString() });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to acknowledge synchronization.');
    }
  });

  router.get('/employees', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const employees = await authService.listEmployees();
      res.json({ employees });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to list employees.');
    }
  });

  router.post('/employees', requireAdmin, async (req: Request, res: Response) => {
    try {
      const created = await authService.createEmployee(req.body, req.authUser!.employeeId);
      broadcastDataChange('employees', 'create', { id: created.id });
      res.status(201).json({ employee: created });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to create employee.' });
    }
  });

  router.put('/employees/:employeeId', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { employeeId } = getParams(req);
      const updated = await authService.updateEmployee(employeeId, req.body);
      if (updated.status !== 'ACTIVE') {
        notifySessionRevoked({ employeeId, reason: `Account status set to ${updated.status}` });
      }
      broadcastDataChange('employees', 'update', { id: employeeId });
      res.json({ employee: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update employee.' });
    }
  });

  router.post('/employees/:employeeId/reset-password', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { employeeId } = getParams(req);
      await authService.resetEmployeePassword(employeeId, req.body?.password);
      notifySessionRevoked({ employeeId, reason: 'Password reset by Host Administrator' });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to reset password.' });
    }
  });

  router.post('/employees/:employeeId/status', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { employeeId } = getParams(req);
      const status = String(req.body?.status || '').toUpperCase() as any;
      if (!['ACTIVE', 'INACTIVE', 'REVOKED', 'DISABLED'].includes(status)) {
        return res.status(400).json({ error: 'Invalid employee status.' });
      }
      const updated = await authService.setEmployeeStatus(employeeId, status, req.body?.reason);
      if (status !== 'ACTIVE') {
        notifySessionRevoked({ employeeId, reason: req.body?.reason || `Account ${status.toLowerCase()} by Host Administrator` });
      }
      broadcastDataChange('employees', 'status', { id: employeeId, status });
      res.json({ employee: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update employee status.' });
    }
  });

  router.post('/employees/:employeeId/terminate-sessions', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { employeeId } = getParams(req);
      const count = await authService.terminateEmployeeSessions(employeeId, 'All sessions terminated by Host Administrator');
      notifySessionRevoked({ employeeId, reason: 'All sessions terminated by Host Administrator' });
      res.json({ success: true, terminated: count });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to terminate employee sessions.' });
    }
  });

  router.get('/monitoring/overview', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const connectedEmpIds = getConnectedEmployeeIds();
      const connectedSessIds = getConnectedSessionIds();
      const [summary, sessions, loginHistory, syncEvents] = await Promise.all([
        authService.getMonitoringSummary(connectedEmpIds, connectedSessIds),
        authService.listSessions(connectedSessIds),
        authService.listLoginHistory(100),
        authService.listSyncEvents(undefined, undefined, 100),
      ]);
      res.json({ summary, sessions, loginHistory, syncEvents });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load host monitoring overview.');
    }
  });

  router.post('/monitoring/sessions/:sessionId/terminate', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { sessionId } = getParams(req);
      await authService.terminateSession(sessionId, 'Disconnected by Host Administrator');
      notifySessionRevoked({ sessionId, reason: 'Session terminated by Host Administrator' });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to terminate session.' });
    }
  });

  // ===================== CENTRAL SERVER CONNECTION CONFIGURATION (ADMIN ONLY) =====================
  router.get('/server-config', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const config = await serverConfigService.getConfig();
      const network = serverConfigService.detectNetworkInterfaces();
      res.json({ config, network });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load central server configuration.');
    }
  });

  router.put('/server-config', requireAdmin, async (req: Request, res: Response) => {
    try {
      const updated = await serverConfigService.updateConfig(req.body || {}, req.authUser?.employeeId);
      broadcastDataChange('server-config', 'update', { config_version: updated.config_version });
      res.json({ config: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Invalid central server configuration.' });
    }
  });

  router.post('/server-config/rollback', requireAdmin, async (req: Request, res: Response) => {
    try {
      const restored = await serverConfigService.rollbackConfig(req.authUser?.employeeId);
      broadcastDataChange('server-config', 'rollback', { config_version: restored.config_version });
      res.json({ config: restored });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to roll back server configuration.' });
    }
  });

  router.post('/server-config/test', requireAdmin, async (req: Request, res: Response) => {
    try {
      const result = await serverConfigService.testEndpoint({
        host: req.body?.host,
        port: req.body?.port,
        protocol: req.body?.protocol,
        timeoutMs: req.body?.timeoutMs,
      });
      if (result.reachable && result.dbConnected) {
        await serverConfigService.recordSuccessfulConnection();
      }
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ reachable: false, dbConnected: false, error: err.message });
    }
  });

  // ===================== RESET ALL APPLICATION DATA (FACTORY RESET) =====================
  router.post('/reset-all-data', pinRateLimiter, async (req: Request, res: Response) => {
    try {
      const confirmHeader = String(req.headers['x-eim-confirm-reset'] || req.body?.confirm || '').trim().toUpperCase();
      if (confirmHeader !== 'CONFIRM_RESET_ALL_DATA' && confirmHeader !== 'RESET_ALL_DATA' && confirmHeader !== 'RESET') {
        return res.status(400).json({ error: 'Missing required reset confirmation. Header or body must confirm RESET.' });
      }

      // Authorization: Allow loopback requests, authenticated Host Administrators, OR valid MD / Admin PIN
      const isLoopback = isLoopbackRequest(req);
      const isAuthAdmin = Boolean(req.authUser?.isAdmin);
      const suppliedPin = String(req.headers['x-eim-admin-pin'] || req.body?.admin_pin || '').trim();

      if (!isLoopback && !isAuthAdmin) {
        if (!suppliedPin) {
          return res.status(403).json({ error: 'MD / Admin PIN or Administrator login is required to authorize factory data reset.' });
        }
        const valid = await workstationService.checkAdminPin(suppliedPin);
        if (!valid) {
          return res.status(403).json({ error: 'Incorrect MD / Admin PIN.' });
        }
      }

      // Take an automatic safety snapshot before wiping all tables
      try {
        await backupRestoreService.createFullBackup();
      } catch (backupErr) {
        console.warn('[Reset] Pre-reset safety backup warning:', backupErr);
      }

      const isSqlite = !db.client.config.client || db.client.config.client === 'sqlite3';
      if (isSqlite) {
        await db.raw('PRAGMA foreign_keys = OFF').catch(() => {});
      }

      const tablesToClear = [
        'payment_allocations',
        'customer_payments',
        'supplier_payments',
        'inventory_transactions',
        'stock_balances',
        'invoice_items',
        'invoices',
        'quotation_items',
        'quotations',
        'purchase_order_items',
        'purchase_orders',
        'purchase_invoice_items',
        'purchase_invoices',
        'customer_addresses',
        'customers',
        'suppliers',
        'products',
        'units',
        'categories',
        'warehouses',
        'quotation_sequences',
        'numbering_sequences',
        'letterhead_template_overrides',
        'letterhead_templates',
        'audit_logs',
        'branches',
        'company_terms_points',
        'company_settings',
        'companies',
        'sync_events',
        'workstation_permissions',
      ];

      for (const table of tablesToClear) {
        const exists = await db.schema.hasTable(table);
        if (exists) {
          await db(table).del();
        }
      }

      if (await db.schema.hasTable('app_settings')) {
        await db('app_settings').update({
          operating_mode: 'SINGLE_COMPUTER',
          theme: 'light',
          server_port: 4200,
          show_company_selector_on_startup: 1,
          admin_pin_hash: null,
          default_staff_menus_json: null,
          last_seen_utc: null,
          license_data_json: null,
          invoice_save_path: null,
          quotation_save_path: null,
          purchase_save_path: null,
          report_save_path: null,
          backup_save_path: null,
          excel_export_save_path: null,
          software_icon: null,
          auto_backup_enabled: 1,
          auto_backup_frequency: 'DAILY',
          auto_backup_interval_days: 1,
          auto_backup_retention_days: 30,
          auto_backup_max_count: 30,
          last_auto_backup_at: null,
        }).catch(() => {});
      }

      if (isSqlite) {
        await db.raw('PRAGMA foreign_keys = ON').catch(() => {});
        try {
          await db.raw('PRAGMA wal_checkpoint(TRUNCATE)');
          await db.raw('VACUUM');
        } catch {}
      }

      // Clean up uploaded letterheads and icons (preserve backups so user can restore after wipe)
      const dataDir = getDefaultDataDir();
      for (const sub of ['letterheads', 'icons']) {
        const subDir = path.join(dataDir, sub);
        if (fs.existsSync(subDir)) {
          try {
            fs.rmSync(subDir, { recursive: true, force: true });
            fs.mkdirSync(subDir, { recursive: true });
          } catch (e) {
            console.warn('[Reset] Error clearing subfolder:', sub, e);
          }
        }
      }

      // Reset Direct LAN desktop config file to clean host defaults
      const lanFile = path.join(dataDir, 'lan-config.json');
      if (fs.existsSync(lanFile)) {
        try {
          const cleanLanConfig = {
            role: 'LAN_HOST',
            hostIp: '',
            port: 4200,
            deviceId: 'pc-main-workstation',
            deviceName: 'Main Workstation',
            staffName: '',
            minimizeToTray: true,
            autoStartOnBoot: false,
          };
          fs.writeFileSync(lanFile, JSON.stringify(cleanLanConfig, null, 2), 'utf8');
        } catch (err) {
          console.warn('[Reset] Could not reset lan-config.json:', err);
        }
      }

      res.json({ success: true, message: 'All companies and business data have been completely wiped to factory state.' });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to reset application data.');
    }
  });

  // ===================== APP SETTINGS =====================
  router.get('/settings', async (_req: Request, res: Response) => {
    try {
      let settings = await db('app_settings').first();
      if (!settings) {
        const { seedInitialData } = await import('./database/seed');
        await seedInitialData(db);
        settings = await db('app_settings').first();
      }
      res.json(
        sanitizeAppSettings(
          settings || {
            operating_mode: 'SINGLE_COMPUTER',
            db_type: 'sqlite',
            server_port: 4200,
            show_company_selector_on_startup: true,
            theme: 'light',
          }
        )
      );
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load application settings.');
    }
  });

  router.put('/settings', async (req: Request, res: Response) => {
    try {
      const allowedCols = new Set([
        'operating_mode',
        'db_type',
        'pg_host',
        'pg_port',
        'pg_database',
        'pg_user',
        'pg_password',
        'server_port',
        'show_company_selector_on_startup',
        'theme',
        'invoice_save_path',
        'quotation_save_path',
        'purchase_save_path',
        'report_save_path',
        'backup_save_path',
        'excel_export_save_path',
        'software_icon',
        'auto_backup_enabled',
        'auto_backup_frequency',
        'auto_backup_interval_days',
        'auto_backup_retention_days',
        'auto_backup_max_count',
        'last_auto_backup_at',
      ]);
      const savePathCols = new Set([
        'invoice_save_path',
        'quotation_save_path',
        'purchase_save_path',
        'report_save_path',
        'backup_save_path',
        'excel_export_save_path',
      ]);
      const hostSensitiveCols = new Set([
        'operating_mode',
        'db_type',
        'pg_host',
        'pg_port',
        'pg_database',
        'pg_user',
        'pg_password',
        'server_port',
        ...savePathCols,
      ]);

      const body = req.body || {};
      const touchesHostSensitive = Object.keys(body).some((k) => hostSensitiveCols.has(k));
      if (touchesHostSensitive && !isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        return res.status(403).json({
          error: 'Server database and local folder settings can only be modified from the host machine or by an Administrator.',
        });
      }

      const updateData: Record<string, any> = { updated_at: new Date().toISOString() };
      for (const [k, v] of Object.entries(body)) {
        if (!allowedCols.has(k)) continue;
        if (k === 'pg_password') {
          // Only overwrite saved password when a non-empty value is explicitly supplied
          if (typeof v === 'string' && v.trim().length > 0) {
            updateData[k] = v;
          }
          continue;
        }
        if (savePathCols.has(k)) {
          updateData[k] = validateSafeLocalSaveDir(v as any);
          continue;
        }
        updateData[k] = v;
      }

      const existing = await db('app_settings').first();
      const iconChanged =
        Object.prototype.hasOwnProperty.call(updateData, 'software_icon') &&
        (existing?.software_icon || '') !== (updateData.software_icon || '');

      if (existing) {
        await db('app_settings').where({ id: existing.id }).update(updateData);
      } else {
        const { v4: uuidv4 } = await import('uuid');
        await db('app_settings').insert({
          id: uuidv4(),
          operating_mode: 'SINGLE_COMPUTER',
          db_type: 'sqlite',
          server_port: 4200,
          show_company_selector_on_startup: true,
          theme: 'light',
          ...updateData,
          created_at: new Date().toISOString(),
        });
      }
      if (iconChanged && isLoopbackRequest(req)) {
        try {
          await applySoftwareIconToDesktop(updateData.software_icon || null);
        } catch (iconErr) {
          console.warn('[Settings] Desktop icon apply warning:', iconErr);
        }
      }
      const settings = await db('app_settings').first();
      broadcastDataChange('settings', 'update', { keys: Object.keys(updateData) });
      res.json(sanitizeAppSettings(settings));
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to save application settings.' });
    }
  });

  router.post('/settings/software-icon', adminRateLimiter, async (req: Request, res: Response) => {
    try {
      const softwareIcon =
        typeof req.body?.software_icon === 'string' && req.body.software_icon.trim()
          ? req.body.software_icon.trim()
          : null;

      // Only allow local host requests to invoke Windows desktop shortcut updates
      const desktopResult = isLoopbackRequest(req)
        ? await applySoftwareIconToDesktop(softwareIcon)
        : {
            desktopUpdated: false,
            shortcutsUpdated: [] as string[],
            message: 'Software icon saved for web clients.',
          };

      const now = new Date().toISOString();
      const existing = await db('app_settings').first();
      if (existing) {
        await db('app_settings').where({ id: existing.id }).update({
          software_icon: softwareIcon,
          updated_at: now,
        });
      } else {
        const { v4: uuidv4 } = await import('uuid');
        await db('app_settings').insert({
          id: uuidv4(),
          operating_mode: 'SINGLE_COMPUTER',
          db_type: 'sqlite',
          server_port: 4200,
          show_company_selector_on_startup: true,
          theme: 'light',
          software_icon: softwareIcon,
          created_at: now,
          updated_at: now,
        });
      }

      broadcastDataChange('settings', 'icon', { hasIcon: Boolean(softwareIcon) });
      res.json({
        success: true,
        software_icon: softwareIcon,
        ...desktopResult,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update software icon' });
    }
  });

  // ===================== SYSTEM DIAGNOSTICS & TELEMETRY =====================
  router.get('/system/diagnostics', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. System diagnostics are restricted to the Host computer and Owner Admin.' });
      }
      const zipBuffer = await diagnosticsService.createDiagnosticsZipBuffer();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="diagnostics_${Date.now()}.zip"`);
      res.send(zipBuffer);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to generate diagnostics bundle: ' + err.message });
    }
  });

  // ===================== OFFLINE SOFTWARE UPDATE & LAN SYNC =====================
  const updateUpload = multer({
    dest: path.join(getDefaultDataDir(), 'temp'),
    limits: { fileSize: 500 * 1024 * 1024 }, // Up to 500MB
  });

  router.get('/system/version', async (_req: Request, res: Response) => {
    try {
      let version = '2.0.0';
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'));
        if (pkg.version) version = pkg.version;
      } catch {}

      const candidatePaths = [
        path.join(process.cwd(), 'release', 'Enterprise-Invoice-Update', 'app.asar'),
        path.join(process.cwd(), 'version 2.0', 'win-unpacked', 'resources', 'app.asar'),
        (process as any).resourcesPath ? path.join((process as any).resourcesPath, 'app.asar') : '',
      ].filter(Boolean);

      const hasUpdateBundle = candidatePaths.some((p) => fs.existsSync(p));

      res.json({
        success: true,
        version,
        appName: 'Enterprise Management',
        hasUpdateBundle,
        dataDir: getDefaultDataDir(),
        serverHost: process.env.SERVER_HOST || '0.0.0.0',
        serverPort: process.env.ACTUAL_SERVER_PORT || 4200,
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/system/update-bundle', async (_req: Request, res: Response) => {
    try {
      const candidatePaths = [
        path.join(process.cwd(), 'release', 'Enterprise-Invoice-Update', 'app.asar'),
        path.join(process.cwd(), 'version 2.0', 'win-unpacked', 'resources', 'app.asar'),
        (process as any).resourcesPath ? path.join((process as any).resourcesPath, 'app.asar') : '',
      ].filter(Boolean);

      const found = candidatePaths.find((p) => fs.existsSync(p));
      if (!found) {
        return res.status(404).json({
          error: 'Update bundle not found on this host. Run npm run package:update to generate it.',
        });
      }

      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', 'attachment; filename="app.asar"');
      const stream = fs.createReadStream(found);
      stream.pipe(res);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to stream update package: ' + err.message });
    }
  });

  router.post('/system/install-offline-update', pinRateLimiter, updateUpload.single('updateFile'), async (req: Request, res: Response) => {
    try {
      if (!isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        if (req.file?.path) { try { fs.unlinkSync(req.file.path); } catch {} }
        return res.status(403).json({ error: 'Offline software updates can only be installed from the host machine or by an Administrator.' });
      }
      if (!(await requireAdminAuthorization(req, res))) {
        if (req.file?.path) { try { fs.unlinkSync(req.file.path); } catch {} }
        return;
      }
      if (!req.file) {
        return res.status(400).json({ error: 'Please select an update file (.asar).' });
      }

      const uploadedPath = req.file.path;
      const stat = fs.statSync(uploadedPath);
      if (stat.size < 1024 * 1024) {
        try { fs.unlinkSync(uploadedPath); } catch {}
        return res.status(400).json({ error: 'Uploaded file is too small or invalid.' });
      }

      // 1. Immediate Safety Backup of SQLite database
      const dbPath = getDefaultSqlitePath();
      let backupPath = null;
      if (fs.existsSync(dbPath)) {
        const backupDir = path.join(getDefaultDataDir(), 'backups');
        if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        backupPath = path.join(backupDir, `pre_update_safety_backup_${stamp}.sqlite3`);
        fs.copyFileSync(dbPath, backupPath);
      }

      // 2. Identify target asar
      const candidateTargets = [
        (process as any).resourcesPath ? path.join((process as any).resourcesPath, 'app.asar') : '',
        path.join(process.cwd(), 'version 2.0', 'win-unpacked', 'resources', 'app.asar'),
      ].filter(Boolean);

      const targetAsar = candidateTargets.find((p) => fs.existsSync(p)) || candidateTargets[0];

      if (targetAsar) {
        const targetDir = path.dirname(targetAsar);
        if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

        const stagedPath = targetAsar + '.staged';
        fs.copyFileSync(uploadedPath, stagedPath);
        const oldPath = targetAsar + '.old';
        if (fs.existsSync(oldPath)) {
          try { fs.unlinkSync(oldPath); } catch {}
        }
        if (fs.existsSync(targetAsar)) {
          try {
            fs.renameSync(targetAsar, oldPath);
          } catch {
            fs.copyFileSync(stagedPath, targetAsar);
            try { fs.unlinkSync(stagedPath); } catch {}
          }
        }
        if (fs.existsSync(stagedPath)) {
          fs.renameSync(stagedPath, targetAsar);
        }
        try { fs.unlinkSync(oldPath); } catch {}
      }
      try { fs.unlinkSync(uploadedPath); } catch {}

      res.json({
        success: true,
        message: 'Update installed successfully! All invoices, data, and network connection are 100% preserved. Please restart the software.',
        backupPath,
      });
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to install update: ' + err.message });
    }
  });

  // ===================== DESKTOP & WORKSTATION LAN CONFIG =====================
  router.get('/system/lan-config', async (_req: Request, res: Response) => {
    try {
      const dataDir = getDefaultDataDir();
      const lanFile = path.join(dataDir, 'lan-config.json');
      if (fs.existsSync(lanFile)) {
        const raw = fs.readFileSync(lanFile, 'utf8');
        return res.json({ config: JSON.parse(raw) });
      }
      res.json({
        config: {
          role: 'LAN_HOST',
          hostIp: '',
          port: 4200,
          deviceId: 'local-pc',
          deviceName: 'Local Workstation',
          staffName: '',
        },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/system/lan-config', adminRateLimiter, async (req: Request, res: Response) => {
    try {
      if (!isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        return res.status(403).json({ error: 'Host LAN configuration can only be modified from the host computer or by an Administrator.' });
      }
      const dataDir = getDefaultDataDir();
      const lanFile = path.join(dataDir, 'lan-config.json');
      let current: any = {};
      if (fs.existsSync(lanFile)) {
        try {
          current = JSON.parse(fs.readFileSync(lanFile, 'utf8'));
        } catch {
          current = {};
        }
      }
      const updated = {
        ...current,
        role: req.body?.role === 'LAN_CLIENT' ? 'LAN_CLIENT' : (current.role === 'LAN_CLIENT' ? 'LAN_CLIENT' : 'LAN_HOST'),
        hostIp: req.body?.hostIp !== undefined ? String(req.body.hostIp).trim() : current.hostIp || '',
        port: Number(req.body?.port) || current.port || 4200,
        staffName: req.body?.staffName !== undefined ? String(req.body.staffName).trim() : current.staffName || '',
        deviceName: req.body?.deviceName !== undefined ? String(req.body.deviceName).trim() : current.deviceName || '',
        deviceId: req.body?.deviceId || current.deviceId || `ws-${Date.now()}`,
        minimizeToTray: req.body?.minimizeToTray !== undefined ? Boolean(req.body.minimizeToTray) : current.minimizeToTray ?? true,
        autoStartOnBoot: req.body?.autoStartOnBoot !== undefined ? Boolean(req.body.autoStartOnBoot) : current.autoStartOnBoot ?? false,
      };
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(lanFile, JSON.stringify(updated, null, 2), 'utf8');
      res.json({ success: true, config: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // ===================== DATABASE MODE & FIRST-RUN LAN SETUP =====================
  router.get('/database/mode', async (_req: Request, res: Response) => {
    try {
      const activeConfig = getActiveDbConfig();
      let connected = false;
      try {
        await db.raw('SELECT 1');
        connected = true;
      } catch {
        connected = false;
      }
      res.json({
        type: activeConfig?.type || 'sqlite',
        connected,
        config: activeConfig
          ? {
              type: activeConfig.type,
              pgHost: activeConfig.pgHost,
              pgPort: activeConfig.pgPort,
              pgDatabase: activeConfig.pgDatabase,
              pgUser: activeConfig.pgUser,
            }
          : { type: 'sqlite' },
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/database/auto-sync', adminRateLimiter, async (req: Request, res: Response) => {
    if (!isLoopbackRequest(req) && !req.authUser?.isAdmin) {
      return res.status(403).json({ error: 'Database mode synchronization is only allowed directly from the host computer or by an Administrator.' });
    }
    const { role } = req.body || {};
    try {
      if (role === 'STANDALONE' || role === 'LAN_CLIENT') {
        await switchDatabase({ type: 'sqlite' });
        return res.json({ success: true, type: 'sqlite', message: 'Automatically synchronized to SQLite WAL Mode.' });
      } else if (role === 'LAN_HOST') {
        await switchDatabase({ type: 'auto' });
        const activeConfig = getActiveDbConfig();
        return res.json({
          success: true,
          type: activeConfig?.type || 'sqlite',
          message: `Automatically synchronized to ${activeConfig?.type === 'postgres' ? 'PostgreSQL' : 'SQLite WAL'} Mode.`,
        });
      }
      return res.json({ success: true, type: getActiveDbConfig()?.type || 'sqlite' });
    } catch {
      await switchDatabase({ type: 'sqlite' });
      return res.json({ success: true, type: 'sqlite', message: 'Fallback to SQLite WAL Mode.' });
    }
  });

  router.post('/database/switch', adminRateLimiter, async (req: Request, res: Response) => {
    if (!isLoopbackRequest(req) && !req.authUser?.isAdmin) {
      return res.status(403).json({ error: 'Database mode switching is only allowed directly from the host computer or by an Administrator.' });
    }
    const { type, pg_host, pg_port, pg_database, pg_user, pg_password } = req.body || {};
    try {
      if (type === 'postgres') {
        const { host, port } = validateSafeDatabaseHost(pg_host, pg_port);
        await switchDatabase({
          type: 'postgres',
          pgHost: host,
          pgPort: port,
          pgDatabase: String(pg_database).trim(),
          pgUser: String(pg_user).trim(),
          pgPassword: pg_password ? String(pg_password) : undefined,
        });
      } else {
        await switchDatabase({ type: 'sqlite' });
      }
      res.json({ success: true, message: `Database successfully switched to ${type === 'postgres' ? 'PostgreSQL LAN Mode' : 'Local SQLite Mode'}!` });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/backups/rolling', async (_req: Request, res: Response) => {
    try {
      const result = await backupRestoreService.runDailyRollingBackup();
      res.json({ success: true, created: Boolean(result?.backup), backup: result?.backup, details: result });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.get('/backups/auto-backup/settings', async (req: Request, res: Response) => {
    try {
      const companyId = req.query.companyId ? String(req.query.companyId).trim() : undefined;
      const settings = await backupRestoreService.getAutoBackupSettings(companyId);
      res.json(settings);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.put('/backups/auto-backup/settings', async (req: Request, res: Response) => {
    try {
      const companyId = req.body?.companyId ? String(req.body.companyId).trim() : undefined;
      const updated = await backupRestoreService.updateAutoBackupSettings(req.body || {}, companyId);
      res.json({ success: true, settings: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/backups/auto-backup/run', async (req: Request, res: Response) => {
    try {
      const companyId = req.body?.companyId ? String(req.body.companyId).trim() : undefined;
      const result = await backupRestoreService.runDailyRollingBackup(true, companyId);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  router.post('/settings/test-db', dbTestRateLimiter, async (req: Request, res: Response) => {
    if (!isLoopbackRequest(req) && !req.authUser?.isAdmin) {
      return res.status(403).json({ success: false, error: 'Database connection testing is only allowed from the host machine or by an Administrator.' });
    }
    const { pg_host, pg_port, pg_database, pg_user, pg_password } = req.body || {};
    if (!pg_host || !pg_database || !pg_user) {
      return res.status(400).json({ success: false, error: 'Host IP address, database name, and username are required.' });
    }
    try {
      const { host, port } = validateSafeDatabaseHost(pg_host, pg_port);
      let effectivePassword = typeof pg_password === 'string' && pg_password.length > 0 ? pg_password : undefined;
      if (!effectivePassword) {
        const saved = await db('app_settings').first();
        effectivePassword = saved?.pg_password || undefined;
      }

      const testKnex = knex({
        client: 'pg',
        connection: {
          host,
          port,
          database: String(pg_database).trim(),
          user: String(pg_user).trim(),
          password: effectivePassword,
          connectionTimeoutMillis: 5000,
        },
      });
      await testKnex.raw('SELECT 1');
      // Validate schema migration readiness
      await runMigrations(testKnex);
      await testKnex.destroy();
      res.json({ success: true, message: `Successfully connected to PostgreSQL server at ${host}:${port} and validated schema migrations!` });
    } catch (err: any) {
      console.warn('[Settings] PostgreSQL connection test failed:', err?.message || err);
      const safeErr =
        err?.message && /Invalid database host|not permitted|Database port|Tier Restriction/.test(err.message)
          ? err.message
          : 'Unable to connect to PostgreSQL host. Please verify host, port, database name, credentials, and network connectivity.';
      res.status(400).json({ success: false, error: safeErr });
    }
  });

  // ===================== COMPANIES & BRANCHES =====================
  router.get('/companies', async (req: Request, res: Response) => {
    try {
      const companies = await companyService.getAllCompanies();
      res.json(companies);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies', requireAdmin, async (req: Request, res: Response) => {
    try {
      const company = await companyService.createCompany(req.body);
      res.status(201).json(company);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const company = await companyService.getCompanyById(companyId);
      if (!company) return res.status(404).json({ error: 'Company not found' });
      res.json(company);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.put('/companies/:companyId', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const company = await companyService.updateCompany(companyId, req.body);
      res.json(company);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/default', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      await companyService.setDefaultCompany(companyId);
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.delete('/companies/:companyId', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can delete companies.' });
      }
      const { companyId } = getParams(req);
      await companyService.deleteCompany(companyId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/branches', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const branches = await companyService.getBranches(companyId);
      res.json(branches);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/branches', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const branch = await companyService.createBranch(companyId, req.body);
      res.status(201).json(branch);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/branches/:branchId', requireAdmin, async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can delete branches.' });
      }
      const { companyId, branchId } = getParams(req);
      await companyService.deleteBranch(companyId, branchId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/branches/:branchId', requireAdmin, async (req: Request, res: Response) => {
    try {
      const { companyId, branchId } = getParams(req);
      const branch = await companyService.updateBranch(companyId, branchId, req.body);
      res.json(branch);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/settings', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const settings = await companyService.getCompanySettings(companyId);
      res.json(settings);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load company settings.');
    }
  });

  router.get('/companies/:companyId/terms-points', requireMenuAccess(['terms_library', 'invoices', 'invoices_other', 'quotations']), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const docType = typeof req.query.doc_type === 'string' ? req.query.doc_type : undefined;
      const points = await companyService.getTermsPoints(companyId, docType);
      res.json(points);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load terms points.');
    }
  });

  router.post('/companies/:companyId/terms-points', requireMenuAccess(['terms_library', 'invoices', 'invoices_other', 'quotations']), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const { text, doc_type } = req.body || {};
      const created = await companyService.createTermsPoint(companyId, text, doc_type || 'ALL');
      res.status(201).json(created);
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to save term point.' });
    }
  });

  router.delete('/companies/:companyId/terms-points/:pointId', requireMenuAccess(['terms_library', 'invoices', 'invoices_other', 'quotations']), async (req: Request, res: Response) => {
    try {
      const { companyId, pointId } = getParams(req);
      await companyService.deleteTermsPoint(companyId, pointId);
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to delete term point.');
    }
  });

  router.put('/companies/:companyId/settings', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const savePathKeys = [
        'invoice_save_path',
        'quotation_save_path',
        'purchase_save_path',
        'report_save_path',
        'backup_save_path',
        'excel_export_save_path',
      ];
      const body = req.body || {};
      const touchesSavePath = savePathKeys.some((k) => Object.prototype.hasOwnProperty.call(body, k));
      if (touchesSavePath && !isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        return res.status(403).json({ error: 'Local file save folders can only be modified from the host machine or by an Administrator.' });
      }
      const settings = await companyService.updateCompanySettings(companyId, body);
      broadcastDataChange('company-settings', 'update', { companyId });
      res.json(settings);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // Backward-compatible server-side pagination helper (only slices when ?limit= is provided)
  const applyOptionalPagination = <T>(rows: T[], req: Request, res: Response): T[] => {
    const rawLimit = req.query.limit;
    if (rawLimit === undefined || rawLimit === '') return rows;
    const limit = Math.min(1000, Math.max(1, Number(rawLimit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    res.setHeader('X-Total-Count', String(rows.length));
    res.setHeader('X-Limit', String(limit));
    res.setHeader('X-Offset', String(offset));
    return rows.slice(offset, offset + limit);
  };

  // ===================== MASTER DATA =====================
  // Customers
  router.get('/companies/:companyId/customers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const search = req.query.search as string;
      const customers = await masterDataService.getCustomers(companyId, search);
      res.json(applyOptionalPagination(customers, req, res));
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/customers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const customer = await masterDataService.createCustomer(companyId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'CUSTOMER',
        entityId: customer.id,
        action: 'CREATE',
        details: `Created customer "${customer.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'CUSTOMERS',
        partyName: customer.name,
      });
      broadcastDataChange('customers', 'create', customer);
      res.status(201).json(customer);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/customers/:customerId', async (req: Request, res: Response) => {
    try {
      const { companyId, customerId } = getParams(req);
      const customer = await masterDataService.updateCustomer(companyId, customerId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'CUSTOMER',
        entityId: customer.id,
        action: 'UPDATE',
        details: `Updated customer "${customer.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'CUSTOMERS',
        partyName: customer.name,
      });
      broadcastDataChange('customers', 'update', customer);
      res.json(customer);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/customers/:customerId', async (req: Request, res: Response) => {
    try {
      const { companyId, customerId } = getParams(req);
      await masterDataService.archiveCustomer(companyId, customerId);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'CUSTOMER',
        entityId: customerId,
        action: 'DELETE',
        details: `Archived customer ${customerId}`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'CUSTOMERS',
      });
      broadcastDataChange('customers', 'delete', { id: customerId });
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  // Suppliers
  router.get('/companies/:companyId/suppliers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const search = req.query.search as string;
      const suppliers = await masterDataService.getSuppliers(companyId, search);
      res.json(suppliers);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/suppliers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const supplier = await masterDataService.createSupplier(companyId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'SUPPLIER',
        entityId: supplier.id,
        action: 'CREATE',
        details: `Created supplier "${supplier.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'SUPPLIERS',
        partyName: supplier.name,
      });
      broadcastDataChange('suppliers', 'create', supplier);
      res.status(201).json(supplier);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/suppliers/:supplierId', async (req: Request, res: Response) => {
    try {
      const { companyId, supplierId } = getParams(req);
      const supplier = await masterDataService.updateSupplier(companyId, supplierId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'SUPPLIER',
        entityId: supplier.id,
        action: 'UPDATE',
        details: `Updated supplier "${supplier.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'SUPPLIERS',
        partyName: supplier.name,
      });
      broadcastDataChange('suppliers', 'update', supplier);
      res.json(supplier);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/suppliers/:supplierId', async (req: Request, res: Response) => {
    try {
      const { companyId, supplierId } = getParams(req);
      await masterDataService.archiveSupplier(companyId, supplierId);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'SUPPLIER',
        entityId: supplierId,
        action: 'DELETE',
        details: `Archived supplier ${supplierId}`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'SUPPLIERS',
      });
      broadcastDataChange('suppliers', 'delete', { id: supplierId });
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  // Products & Services
  router.get('/companies/:companyId/products', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const products = await masterDataService.getProducts(companyId, {
        item_type: req.query.item_type as any,
        category_id: req.query.category_id as string,
        search: req.query.search as string,
      });
      res.json(applyOptionalPagination(products, req, res));
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/products', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const product = await masterDataService.createProduct(companyId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'PRODUCT',
        entityId: product.id,
        action: 'CREATE',
        details: `Created product "${product.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'PRODUCTS',
        amount: product.selling_price,
      });
      broadcastDataChange('products', 'create', product);
      res.status(201).json(product);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/products/:productId', async (req: Request, res: Response) => {
    try {
      const { companyId, productId } = getParams(req);
      const product = await masterDataService.updateProduct(companyId, productId, req.body);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'PRODUCT',
        entityId: product.id,
        action: 'UPDATE',
        details: `Updated product "${product.name}"`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'PRODUCTS',
        amount: product.selling_price,
      });
      broadcastDataChange('products', 'update', product);
      res.json(product);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/products/:productId', async (req: Request, res: Response) => {
    try {
      const { companyId, productId } = getParams(req);
      await masterDataService.archiveProduct(companyId, productId);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'PRODUCT',
        entityId: productId,
        action: 'DELETE',
        details: `Archived product ${productId}`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'PRODUCTS',
      });
      broadcastDataChange('products', 'delete', { id: productId });
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  // Categories & Units
  router.get('/companies/:companyId/categories', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const cats = await masterDataService.getCategories(companyId);
      res.json(cats);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/categories', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const cat = await masterDataService.createCategory(companyId, req.body.name, req.body.description);
      broadcastDataChange('products', 'category', cat);
      res.status(201).json(cat);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/categories/:categoryId', async (req: Request, res: Response) => {
    try {
      const { companyId, categoryId } = getParams(req);
      await masterDataService.deleteCategory(companyId, categoryId);
      broadcastDataChange('products', 'category', { id: categoryId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/units', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const units = await masterDataService.getUnits(companyId);
      res.json(units);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  // Numbering Sequences
  router.get('/companies/:companyId/sequences', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const seqs = await masterDataService.getSequences(companyId);
      res.json(seqs);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.put('/companies/:companyId/sequences/:seqId', async (req: Request, res: Response) => {
    try {
      const { companyId, seqId } = getParams(req);
      const seq = await masterDataService.updateSequence(companyId, seqId, req.body);
      broadcastDataChange('sequences', 'update', { companyId });
      res.json(seq);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/sequences/preview', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const docType = (req.query.document_type as string) || 'TAX_INVOICE';
      const branchId = req.query.branch_id as string;
      const preview = await NumberingService.previewNextNumber(db, companyId, docType, branchId);
      res.json({ preview });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  // ===================== WORKSTATION PERMISSIONS & MD CONTROLS =====================
  router.get('/workstations/me', async (req: Request, res: Response) => {
    try {
      const meta = getRequestDeviceMeta(req);
      const ws = await workstationService.registerOrTouchWorkstation(
        meta.deviceId || 'local-host-pc',
        meta.deviceName,
        meta.remoteIp,
        meta.isLocal,
        meta.staffName,
        Boolean(req.authUser?.isCentralHost || req.authUser?.isAdmin)
      );
      const [hasAdminPin, hasCustomPin] = await Promise.all([
        workstationService.hasAdminPin(),
        workstationService.isCustomAdminPinSet(),
      ]);
      res.json({
        workstation: ws,
        has_admin_pin: hasAdminPin,
        has_custom_pin: hasCustomPin,
        menu_catalog: MENU_CATALOG,
        presets: PRESET_PERMISSIONS,
      });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load workstation permissions.');
    }
  });

  const menusToEmployeePermissions = (allowedMenus: string[] = [], isAdmin = false) => {
    const perms: Record<string, Record<string, boolean>> = {};
    const mods: AppModuleKey[] = [
      'dashboard', 'invoices', 'quotations', 'customers', 'suppliers',
      'products', 'inventory', 'stock', 'purchases', 'reports',
      'settings', 'employees', 'backup_restore',
    ];
    for (const m of mods) {
      perms[m] = {
        view: isAdmin, create: isAdmin, edit: isAdmin,
        delete: isAdmin, approve: isAdmin, export: isAdmin, admin: isAdmin,
      };
    }
    if (isAdmin) return perms;

    const set = new Set((allowedMenus || []).map((x) => String(x).toLowerCase()));
    const grantOps = (mod: AppModuleKey, canApprove = false) => {
      perms[mod] = { view: true, create: true, edit: true, delete: false, approve: canApprove, export: true, admin: false };
    };
    if (set.has('dashboard')) perms.dashboard.view = true;
    if (set.has('invoices') || set.has('invoices_other') || set.has('payments')) grantOps('invoices', true);
    if (set.has('quotations')) grantOps('quotations', true);
    if (set.has('customers')) grantOps('customers');
    if (set.has('suppliers')) grantOps('suppliers');
    if (set.has('products')) grantOps('products');
    if (set.has('purchases')) grantOps('purchases', true);
    if (set.has('inventory')) { grantOps('inventory'); grantOps('stock'); }
    if (set.has('reports') || set.has('work_summary')) { perms.reports.view = true; perms.reports.export = true; }
    if (set.has('backup_restore')) { perms.backup_restore.view = true; perms.backup_restore.create = true; }
    if (set.has('terms_library') || set.has('letterheads') || set.has('import_export')) {
      perms.settings.view = true; perms.settings.edit = true;
    }
    return perms;
  };

  const toSafeUsername = (raw: string): string => {
    const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '');
    return cleaned.length >= 3 ? cleaned.slice(0, 40) : `staff_${cleaned || 'user'}`;
  };

  router.post('/workstations/staff', async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const rawName = String(req.body?.staff_name || '').trim();
      const staffNames = Array.isArray(req.body?.staff_names) && req.body.staff_names.length > 0
        ? req.body.staff_names
        : rawName.split(/[\r\n,]+/).map((s: string) => s.trim()).filter(Boolean);

      if (staffNames.length === 0) {
        return res.status(400).json({ error: 'Please enter at least one staff member name.' });
      }
      const allowedMenus = req.body?.allowed_menus;
      const canOpenSettings = req.body?.can_open_settings !== undefined ? Boolean(req.body?.can_open_settings) : true;
      const isAdmin = Boolean(req.body?.is_admin);
      const rawPassword = String(req.body?.password || '').trim();
      const rawUsername = String(req.body?.username || '').trim();

      if (rawPassword && rawPassword.length < 6) {
        return res.status(400).json({ error: 'Staff password must be at least 6 characters long.' });
      }

      const createdList = [];
      const createdEmployees = [];
      for (let i = 0; i < staffNames.length; i++) {
        const sName = staffNames[i];
        const ws = await workstationService.createStaffMember(sName, allowedMenus, canOpenSettings, isAdmin);
        createdList.push(ws);

        if (rawPassword) {
          const baseUser = staffNames.length === 1 && rawUsername ? toSafeUsername(rawUsername) : toSafeUsername(sName);
          const existingEmp = await db('employees').whereRaw('LOWER(username) = ?', [baseUser]).first();
          if (existingEmp) {
            const updatedEmp = await authService.updateEmployee(existingEmp.id, {
              full_name: sName,
              role: isAdmin ? 'ADMIN' : 'STAFF',
              status: 'ACTIVE',
              is_admin: isAdmin,
              permissions: menusToEmployeePermissions(allowedMenus, isAdmin),
            });
            await authService.resetEmployeePassword(existingEmp.id, rawPassword);
            createdEmployees.push(updatedEmp);
          } else {
            const empCode = `EMP-${Date.now().toString(36).slice(-4).toUpperCase()}${i + 1}`;
            const emp = await authService.createEmployee(
              {
                full_name: sName,
                employee_code: empCode,
                username: baseUser,
                password: rawPassword,
                role: isAdmin ? 'ADMIN' : 'STAFF',
                is_admin: isAdmin,
                permissions: menusToEmployeePermissions(allowedMenus, isAdmin),
              },
              req.authUser!.employeeId
            );
            createdEmployees.push(emp);
          }
        }
      }
      broadcastDataChange('workstations', 'create');
      if (createdEmployees.length > 0) broadcastDataChange('employees', 'create');
      res.status(201).json({
        success: true,
        count: createdList.length,
        workstation: createdList[0],
        workstations: createdList,
        employees: createdEmployees,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to create staff member(s).' });
    }
  });

  router.post('/workstations/staff/batch', async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const staffList = Array.isArray(req.body?.staff_list) ? req.body.staff_list : [];
      if (staffList.length === 0) {
        return res.status(400).json({ error: 'Staff list cannot be empty.' });
      }
      const created = await workstationService.createStaffMembersBatch(staffList);
      const createdEmployees = [];
      for (let i = 0; i < staffList.length; i++) {
        const item = staffList[i];
        const pwd = String(item?.password || '').trim();
        if (pwd) {
          const uname = toSafeUsername(item?.username || item?.staff_name);
          const isAdmin = Boolean(item?.is_admin);
          const existingEmp = await db('employees').whereRaw('LOWER(username) = ?', [uname]).first();
          if (existingEmp) {
            const updatedEmp = await authService.updateEmployee(existingEmp.id, {
              full_name: String(item.staff_name).trim(),
              role: isAdmin ? 'ADMIN' : 'STAFF',
              status: 'ACTIVE',
              is_admin: isAdmin,
              permissions: menusToEmployeePermissions(item?.allowed_menus || [], isAdmin),
            });
            await authService.resetEmployeePassword(existingEmp.id, pwd);
            createdEmployees.push(updatedEmp);
          } else {
            const empCode = `EMP-${Date.now().toString(36).slice(-4).toUpperCase()}${i + 1}`;
            const emp = await authService.createEmployee(
              {
                full_name: String(item.staff_name).trim(),
                employee_code: empCode,
                username: uname,
                password: pwd,
                role: isAdmin ? 'ADMIN' : 'STAFF',
                is_admin: isAdmin,
                permissions: menusToEmployeePermissions(item?.allowed_menus || [], isAdmin),
              },
              req.authUser!.employeeId
            );
            createdEmployees.push(emp);
          }
        }
      }
      broadcastDataChange('workstations', 'batch_create');
      if (createdEmployees.length > 0) broadcastDataChange('employees', 'create');
      res.status(201).json({
        success: true,
        count: created.length,
        workstations: created,
        employees: createdEmployees,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to create staff members in batch.' });
    }
  });

  router.get('/workstations', async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminReadAuthorization(req, res);
      if (!authorized) return;
      const [workstations, defaultStaffMenus, hasAdminPin, hasCustomPin] = await Promise.all([
        workstationService.listWorkstations(),
        workstationService.getDefaultStaffMenus(),
        workstationService.hasAdminPin(),
        workstationService.isCustomAdminPinSet(),
      ]);
      res.json({
        workstations,
        default_staff_menus: defaultStaffMenus,
        has_admin_pin: hasAdminPin,
        has_custom_pin: hasCustomPin,
        menu_catalog: MENU_CATALOG,
        presets: PRESET_PERMISSIONS,
      });
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to list office workstations.');
    }
  });

  router.put('/workstations/default-staff-menus', adminRateLimiter, async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const menus = await workstationService.setDefaultStaffMenus(req.body?.allowed_menus || []);
      broadcastDataChange('workstations', 'default_menus');
      res.json({ success: true, default_staff_menus: menus });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update default staff menus.' });
    }
  });

  router.put('/workstations/:deviceId', adminRateLimiter, async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const { deviceId } = getParams(req);
      const existingWs = await workstationService.getWorkstationPermission(deviceId);
      const updated = await workstationService.updateWorkstationPermission(deviceId, {
        device_name: req.body?.device_name,
        is_admin: req.body?.is_admin,
        allowed_menus: req.body?.allowed_menus,
        can_open_settings: req.body?.can_open_settings,
      });

      const newPassword = String(req.body?.new_password || '').trim();
      if (newPassword && newPassword.length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters long.' });
      }

      // Sync permissions and/or password with centralized employees table
      const lookupNames = [
        existingWs?.staff_name,
        existingWs?.device_name,
        updated.staff_name,
        updated.device_name,
      ]
        .map((n) => String(n || '').trim().toLowerCase())
        .filter(Boolean);

      let matchedEmp: any = null;
      if (lookupNames.length > 0) {
        matchedEmp = await db('employees')
          .where((qb) => {
            for (const nm of lookupNames) {
              qb.orWhereRaw('LOWER(full_name) = ?', [nm]).orWhereRaw('LOWER(username) = ?', [toSafeUsername(nm)]);
            }
          })
          .first();
      }

      const syncedPerms = menusToEmployeePermissions(updated.allowed_menus || [], Boolean(updated.is_admin));
      if (matchedEmp) {
        let nextIsAdmin = Boolean(updated.is_admin);
        if (!nextIsAdmin && (matchedEmp.is_admin || String(matchedEmp.role || '').toUpperCase() === 'ADMIN')) {
          const otherActiveAdmin = await db('employees')
            .where({ status: 'ACTIVE' })
            .whereNot({ id: matchedEmp.id })
            .where((qb) => qb.where({ is_admin: true }).orWhereRaw("UPPER(role) = 'ADMIN'"))
            .first();
          if (!otherActiveAdmin) {
            nextIsAdmin = true;
          }
        }
        const effectivePerms = nextIsAdmin ? menusToEmployeePermissions(updated.allowed_menus || [], true) : syncedPerms;
        await authService.updateEmployee(matchedEmp.id, {
          full_name: updated.device_name,
          is_admin: nextIsAdmin,
          role: nextIsAdmin ? 'ADMIN' : (String(matchedEmp.role || '').toUpperCase() === 'ADMIN' ? 'STAFF' : matchedEmp.role),
          permissions: effectivePerms as any,
        });
        if (newPassword) {
          await authService.resetEmployeePassword(matchedEmp.id, newPassword);
          notifySessionRevoked({ employeeId: matchedEmp.id, reason: 'Password updated in Settings' });
        }
      } else if (newPassword) {
        const uname = toSafeUsername(req.body?.username || updated.device_name);
        const empCode = `EMP-${Date.now().toString(36).slice(-5).toUpperCase()}`;
        await authService.createEmployee(
          {
            full_name: updated.device_name,
            employee_code: empCode,
            username: uname,
            password: newPassword,
            role: updated.is_admin ? 'ADMIN' : 'STAFF',
            is_admin: Boolean(updated.is_admin),
            permissions: syncedPerms as any,
          },
          req.authUser!.employeeId
        );
      }

      broadcastDataChange('workstations', 'update', { deviceId });
      broadcastDataChange('employees', 'update');
      res.json({ success: true, workstation: updated });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update workstation permissions.' });
    }
  });

  router.delete('/workstations/:deviceId', adminRateLimiter, async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const { deviceId } = getParams(req);
      await workstationService.deleteWorkstation(deviceId);
      broadcastDataChange('workstations', 'delete', { deviceId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to remove workstation.' });
    }
  });

  router.post('/workstations/admin-pin', pinRateLimiter, async (req: Request, res: Response) => {
    try {
      const authorized = await requireAdminAuthorization(req, res);
      if (!authorized) return;
      const newPin = String(req.body?.new_pin || '').trim();
      if (!/^\d{4}$/.test(newPin)) {
        return res.status(400).json({ error: 'MD / Admin PIN must be exactly 4 numeric digits (0-9).' });
      }
      const result = await workstationService.setAdminPin(newPin, req.body?.current_pin ?? null);
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(400).json({ error: err.message || 'Failed to update MD / Admin PIN.' });
    }
  });

  router.post('/workstations/verify-pin', pinRateLimiter, async (req: Request, res: Response) => {
    try {
      const pin = String(req.body?.pin || '').trim();
      if (!/^\d{4}$/.test(pin)) {
        return res.status(400).json({ valid: false, error: 'PIN must be exactly 4 numeric digits.' });
      }
      const valid = await workstationService.checkAdminPin(pin);
      if (!valid) {
        return res.status(403).json({ valid: false, error: 'Incorrect 4-digit MD / Admin PIN.' });
      }
      res.json({ valid: true });
    } catch (err: any) {
      res.status(400).json({ valid: false, error: 'Failed to verify PIN.' });
    }
  });

  // ===================== INVOICES =====================
  router.get('/companies/:companyId/invoices', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const invoices = await invoiceService.getInvoices(companyId, {
        documentType: req.query.document_type as any,
        status: req.query.status as any,
        customerId: req.query.customer_id as string,
        startDate: req.query.start_date as string,
        endDate: req.query.end_date as string,
        search: req.query.search as string,
      });
      res.json(applyOptionalPagination(invoices, req, res));
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/invoices/:invoiceId', async (req: Request, res: Response) => {
    try {
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.getInvoiceById(companyId, invoiceId);
      if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
      res.json(invoice);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/invoices', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const isHost = await isHostOrAdmin(req);
      // Always stamp creator from the server-verified authenticated employee
      const creatorName = meta.staffName || meta.deviceName || 'Staff Workstation';
      const {
        created_by_device_id: _ignoredDeviceId,
        created_by_device_name: _ignoredDeviceName,
        created_by_staff_name: _ignoredStaffName,
        ...invoicePayload
      } = req.body || {};
      const invoice = await invoiceService.createInvoice(companyId, {
        ...invoicePayload,
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: creatorName,
      });
      const archiveRes = await documentArchiveService.archiveInvoice(companyId, invoice.id);
      const savedHostPath = archiveRes.savedPath;
      broadcastDataChange('invoices', 'create', invoice);
      const storageLocation = savedHostPath
        ? isHost
          ? 'Saved on: Host'
          : `Saved on: Host & ${creatorName || meta.staffName || meta.deviceName || 'Staff PC'}`
        : '';
      activityService.recordActivity({
        companyId,
        entityType: 'INVOICE',
        entityId: invoice.id,
        action: 'CREATE',
        details: `Created invoice ${invoice.invoice_number} for customer "${invoice.customer_name}" (Total: ₹ ${Number(invoice.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })})` + (storageLocation ? ` • ${storageLocation}` : ''),
        staffName: creatorName || meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'INVOICE',
        documentNumber: invoice.invoice_number,
        partyName: invoice.customer_name,
        amount: invoice.grand_total,
      }).catch(() => {});
      res.status(201).json({ ...invoice, saved_on_host_path: savedHostPath });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/companies/:companyId/invoices/:invoiceId/creator', async (_req: Request, res: Response) => {
    return res.status(403).json({
      error: 'Document creator attribution is locked to the creating employee and cannot be changed.',
    });
  });

  router.put('/companies/:companyId/invoices/:invoiceId', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can edit invoices.' });
      }
      const { companyId, invoiceId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const {
        created_by_device_id: _ignoredDeviceId,
        created_by_device_name: _ignoredDeviceName,
        created_by_staff_name: _ignoredStaffName,
        ...updatePayload
      } = req.body || {};
      const invoice = await invoiceService.updateInvoice(companyId, invoiceId, updatePayload);
      const archiveResult = await documentArchiveService.archiveInvoice(companyId, invoice.id).catch(() => null);
      broadcastDataChange('invoices', 'update', invoice);

      activityService.recordActivity({
        companyId,
        entityType: 'INVOICE',
        entityId: invoice.id,
        action: 'UPDATE',
        details: `Updated invoice ${invoice.invoice_number} (${invoice.customer_name}) - Grand Total: ₹ ${invoice.grand_total}`,
        staffName: meta.staffName || meta.deviceName || invoice.created_by_device_name || 'Admin / Owner',
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'INVOICE',
        amount: invoice.grand_total,
        documentNumber: invoice.invoice_number,
        partyName: invoice.customer_name,
      }).catch(() => {});

      res.json({ ...invoice, saved_on_host_path: archiveResult?.savedPath || null });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/invoices/:invoiceId/finalize', async (req: Request, res: Response) => {
    try {
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.finalizeInvoice(companyId, invoiceId);
      const meta = getRequestDeviceMeta(req);
      await activityService.recordActivity({
        companyId,
        entityType: 'INVOICE',
        entityId: invoice.id,
        action: 'FINALIZE',
        details: `Finalized invoice ${invoice.invoice_number} for customer ${invoice.customer_name || ''} (Total: ₹ ${invoice.grand_total})`,
        staffName: meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'INVOICE',
        documentNumber: invoice.invoice_number,
        partyName: invoice.customer_name,
        amount: invoice.grand_total,
      });
      documentArchiveService.archiveInvoice(companyId, invoice.id).catch(() => {});
      broadcastDataChange('invoices', 'finalize', invoice);
      res.json(invoice);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/invoices/:invoiceId/mark-paid', async (req: Request, res: Response) => {
    try {
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.markInvoiceAsPaid(companyId, invoiceId, {
        amount: req.body?.amount,
        paymentMethod: req.body?.payment_method,
        paymentDate: req.body?.payment_date,
        referenceNumber: req.body?.reference_number,
        notes: req.body?.notes,
        closeRemainingBalance: req.body?.close_remaining_balance,
      });
      broadcastDataChange('invoices', 'payment', invoice);
      res.json(invoice);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/invoices/:invoiceId/close', async (req: Request, res: Response) => {
    try {
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.closeInvoice(companyId, invoiceId, {
        reason: req.body?.reason,
        notes: req.body?.notes,
      });
      broadcastDataChange('invoices', 'update', invoice);
      res.json(invoice);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/invoices/:invoiceId/cancel', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can cancel invoices.' });
      }
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.cancelInvoice(companyId, invoiceId, req.body.reason);
      broadcastDataChange('invoices', 'cancel', invoice);
      res.json(invoice);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/invoices/:invoiceId', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can delete invoices.' });
      }
      const { companyId, invoiceId } = getParams(req);
      await invoiceService.deleteInvoice(companyId, invoiceId);
      broadcastDataChange('invoices', 'delete', { id: invoiceId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/invoices/:invoiceId/pdf', async (req: Request, res: Response) => {
    try {
      const { companyId, invoiceId } = getParams(req);
      const invoice = await invoiceService.getInvoiceById(companyId, invoiceId);
      if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

      const company = await companyService.getCompanyById(companyId);
      const branch = await db('branches').where({ id: invoice.branch_id }).first();

      let template: any = null;
      const requestedTemplateId = (req.query.template_id as string) || invoice.letterhead_template_id;
      if (requestedTemplateId) {
        template = await letterheadService.getTemplateById(companyId, requestedTemplateId);
      }
      if (!template) {
        template = await letterheadService.getDefaultTemplate(companyId);
      }
      if (template && !template.id.startsWith('builtin-') && (!template.file_path || !fs.existsSync(template.file_path))) {
        template = undefined;
      }

      const requestedLetterheadId =
        req.query.letterhead_id !== undefined
          ? (req.query.letterhead_id as string)
          : invoice.letterhead_background_id;
      let letterheadTemplate: any = null;
      if (requestedLetterheadId) {
        letterheadTemplate = await letterheadService.getTemplateById(companyId, requestedLetterheadId);
      }

      const stampTemplateId = letterheadTemplate?.stamp_template_id || template?.stamp_template_id || null;
      const stampTemplate = stampTemplateId
        ? await letterheadService.getTemplateById(companyId, stampTemplateId)
        : null;

      const mode = (req.query.mode as any) || 'DIGITAL_LETTERHEAD';
      const pdfBytes = await PdfEngine.generateInvoicePdf(invoice, {
        mode,
        template: template || undefined,
        letterheadTemplate: letterheadTemplate || undefined,
        stampTemplate: stampTemplate || undefined,
        company: company!,
        branch,
      });

      // Optional: Securely save to validated local folder if configured in company_settings or app_settings
      try {
        const compSettings = await db('company_settings').where({ company_id: companyId }).first();
        const appSettings = await db('app_settings').first();
        const targetDir = compSettings?.invoice_save_path || appSettings?.invoice_save_path;
        if (targetDir) {
          writePdfToSafeLocalDir(targetDir, invoice.invoice_number, pdfBytes);
        }
      } catch (saveErr) {
        console.warn('[PDF] Custom local directory save blocked/warning:', saveErr);
      }

      const safeHeaderFileName = `${sanitizeFilenameSegment(invoice.invoice_number, 'invoice')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${safeHeaderFileName}"`);
      res.send(Buffer.from(pdfBytes));
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate invoice PDF.');
    }
  });

  // ===================== QUOTATIONS =====================
  // 1-Page Letterhead Ruler Calibration PDF
  router.get('/quotations/calibration-pdf', async (_req: Request, res: Response) => {
    try {
      const pdfBytes = await PdfEngine.generateLetterheadCalibrationPdf();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="Letterhead_Ruler_Calibration.pdf"');
      res.send(Buffer.from(pdfBytes));
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate calibration PDF.');
    }
  });

  router.get('/companies/:companyId/quotations/calibration-pdf', async (_req: Request, res: Response) => {
    try {
      const pdfBytes = await PdfEngine.generateLetterheadCalibrationPdf();
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="Letterhead_Ruler_Calibration.pdf"');
      res.send(Buffer.from(pdfBytes));
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate calibration PDF.');
    }
  });

  router.get('/companies/:companyId/quotations/preview-number', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const nextNumber = await quotationService.previewNextNumber(companyId, req.query.date as string);
      res.json({ quotation_number: nextNumber });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/quotations', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const quotes = await quotationService.getQuotations(companyId, {
        status: req.query.status as any,
        customerId: req.query.customer_id as string,
        search: req.query.search as string,
      });
      res.json(quotes);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/quotations/:quotationId', async (req: Request, res: Response) => {
    try {
      const { companyId, quotationId } = getParams(req);
      const q = await quotationService.getQuotationById(companyId, quotationId);
      if (!q) return res.status(404).json({ error: 'Quotation not found' });
      res.json(q);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/quotations', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const isHost = await isHostOrAdmin(req);
      // Always stamp creator from the server-verified authenticated employee
      const creatorName = meta.staffName || meta.deviceName || 'Staff Workstation';
      const {
        created_by_device_id: _ignoredDeviceId,
        created_by_device_name: _ignoredDeviceName,
        created_by_staff_name: _ignoredStaffName,
        ...quotationPayload
      } = req.body || {};
      const q = await quotationService.createQuotation(companyId, {
        ...quotationPayload,
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: creatorName,
      });
      const archiveRes = await documentArchiveService.archiveQuotation(companyId, q.id);
      const savedHostPath = archiveRes.savedPath;
      broadcastDataChange('quotations', 'create', q);
      const storageLocation = savedHostPath
        ? isHost
          ? 'Saved on: Host'
          : `Saved on: Host & ${creatorName || meta.staffName || meta.deviceName || 'Staff PC'}`
        : '';
      activityService.recordActivity({
        companyId,
        entityType: 'QUOTATION',
        entityId: q.id,
        action: 'CREATE',
        details: `Created quotation ${q.quotation_number} for customer "${q.customer_name}" (Total: ₹ ${Number(q.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })})` + (storageLocation ? ` • ${storageLocation}` : ''),
        staffName: creatorName || meta.staffName || meta.deviceName,
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'QUOTATION',
        documentNumber: q.quotation_number,
        partyName: q.customer_name,
        amount: q.grand_total,
      }).catch(() => {});
      res.status(201).json({ ...q, saved_on_host_path: savedHostPath });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.patch('/companies/:companyId/quotations/:quotationId/creator', async (_req: Request, res: Response) => {
    return res.status(403).json({
      error: 'Document creator attribution is locked to the creating employee and cannot be changed.',
    });
  });

  router.put('/companies/:companyId/quotations/:quotationId', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can edit quotations.' });
      }
      const { companyId, quotationId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const {
        created_by_device_id: _ignoredDeviceId,
        created_by_device_name: _ignoredDeviceName,
        created_by_staff_name: _ignoredStaffName,
        ...updatePayload
      } = req.body || {};
      const q = await quotationService.updateQuotation(companyId, quotationId, updatePayload);
      const archiveResult = await documentArchiveService.archiveQuotation(companyId, q.id).catch(() => null);
      broadcastDataChange('quotations', 'update', q);

      activityService.recordActivity({
        companyId,
        entityType: 'QUOTATION',
        entityId: q.id,
        action: 'UPDATE',
        details: `Updated quotation ${q.quotation_number} (${q.customer_name}) - Grand Total: ₹ ${q.grand_total}`,
        staffName: meta.staffName || meta.deviceName || q.created_by_device_name || 'Admin / Owner',
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'QUOTATION',
        amount: q.grand_total,
        documentNumber: q.quotation_number,
        partyName: q.customer_name,
      }).catch(() => {});

      res.json({ ...q, saved_on_host_path: archiveResult?.savedPath || null });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/quotations/:quotationId/status', async (req: Request, res: Response) => {
    try {
      const { companyId, quotationId } = getParams(req);
      const q = await quotationService.updateQuotationStatus(companyId, quotationId, req.body.status);
      broadcastDataChange('quotations', 'status', q);
      res.json(q);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/quotations/:quotationId/convert-to-invoice', async (req: Request, res: Response) => {
    try {
      const { companyId, quotationId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const invoice = await quotationService.convertToInvoice(companyId, quotationId);
      documentArchiveService.archiveInvoice(companyId, invoice.id).catch(() => {});
      documentArchiveService.archiveQuotation(companyId, quotationId).catch(() => {});
      broadcastDataChange('invoices', 'convert', invoice);
      broadcastDataChange('quotations', 'convert', { id: quotationId });
      activityService.recordActivity({
        companyId,
        entityType: 'QUOTATION',
        entityId: quotationId,
        action: 'CONVERT',
        details: `Converted quotation to Sales Invoice ${invoice.invoice_number} for customer "${invoice.customer_name}" (Total: ₹ ${Number(invoice.grand_total || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })})`,
        staffName: meta.staffName || meta.deviceName || 'Admin / Owner',
        deviceName: meta.deviceName,
        deviceId: meta.deviceId,
        module: 'QUOTATION',
        documentNumber: invoice.invoice_number,
        partyName: invoice.customer_name,
        amount: invoice.grand_total,
      }).catch(() => {});
      res.json(invoice);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/quotations/:quotationId', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Only the Host computer or Admin Owner can delete quotations.' });
      }
      const { companyId, quotationId } = getParams(req);
      await quotationService.deleteQuotation(companyId, quotationId);
      broadcastDataChange('quotations', 'delete', { id: quotationId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/quotations/:quotationId/pdf', async (req: Request, res: Response) => {
    try {
      const { companyId, quotationId } = getParams(req);
      const quotation = await quotationService.getQuotationById(companyId, quotationId);
      if (!quotation) return res.status(404).json({ error: 'Quotation not found' });

      const company = await companyService.getCompanyById(companyId);
      const branch = await db('branches').where({ id: quotation.branch_id }).first();

      let template: any = null;
      const requestedTemplateId = (req.query.template_id as string) || quotation.letterhead_template_id;
      if (requestedTemplateId) {
        template = await letterheadService.getTemplateById(companyId, requestedTemplateId);
      }
      if (!template) {
        template = await letterheadService.getDefaultTemplate(companyId);
      }
      if (template && !template.id.startsWith('builtin-') && (!template.file_path || !fs.existsSync(template.file_path))) {
        template = undefined;
      }

      // Check for margin query overrides
      if (req.query.top_margin_mm) {
        quotation.top_margin_mm = Number(req.query.top_margin_mm);
      }
      if (req.query.bottom_margin_mm) {
        quotation.bottom_margin_mm = Number(req.query.bottom_margin_mm);
      }
      const requestedLetterheadId =
        req.query.letterhead_id !== undefined
          ? (req.query.letterhead_id as string)
          : quotation.letterhead_background_id;
      let letterheadTemplate: any = null;
      if (requestedLetterheadId) {
        letterheadTemplate = await letterheadService.getTemplateById(companyId, requestedLetterheadId);
      }

      const showOverlay = req.query.overlay === 'true' || Boolean(quotation.print_letterhead_overlay) || Boolean(letterheadTemplate);

      const stampTemplateId = letterheadTemplate?.stamp_template_id || template?.stamp_template_id || null;
      const stampTemplate = stampTemplateId
        ? await letterheadService.getTemplateById(companyId, stampTemplateId)
        : null;

      const mode = (req.query.mode as any) || 'DIGITAL_LETTERHEAD';
      const pdfBytes = await PdfEngine.generateQuotationPdf(quotation, {
        mode,
        template: template || undefined,
        letterheadTemplate: letterheadTemplate || undefined,
        stampTemplate: stampTemplate || undefined,
        company: company!,
        branch,
        showOverlay,
      } as any);

      // Optional: Securely save to validated local folder if configured in company_settings or app_settings
      try {
        const compSettings = await db('company_settings').where({ company_id: companyId }).first();
        const appSettings = await db('app_settings').first();
        const targetDir = compSettings?.quotation_save_path || appSettings?.quotation_save_path;
        if (targetDir) {
          writePdfToSafeLocalDir(targetDir, quotation.quotation_number, pdfBytes);
        }
      } catch (saveErr) {
        console.warn('[PDF] Custom local directory save blocked/warning:', saveErr);
      }

      const safeHeaderFileName = `${sanitizeFilenameSegment(quotation.quotation_number, 'quotation')}.pdf`;
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${safeHeaderFileName}"`);
      res.send(Buffer.from(pdfBytes));
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate quotation PDF.');
    }
  });

  // ===================== PURCHASING =====================
  router.get('/companies/:companyId/purchases/orders', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const pos = await purchaseService.getPurchaseOrders(companyId);
      res.json(pos);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/purchases/orders', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const po = await purchaseService.createPurchaseOrder(companyId, req.body);
      broadcastDataChange('purchases', 'create_order', po);
      res.status(201).json(po);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/purchases/orders/:orderId', async (req: Request, res: Response) => {
    try {
      const { companyId, orderId } = getParams(req);
      await purchaseService.deletePurchaseOrder(companyId, orderId);
      broadcastDataChange('purchases', 'delete_order', { id: orderId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/purchases/orders/:orderId/convert-to-bill', async (req: Request, res: Response) => {
    try {
      const { companyId, orderId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const bill = await purchaseService.convertPurchaseOrderToBill(companyId, orderId, {
        warehouse_id: req.body?.warehouse_id,
        bill_number: req.body?.bill_number,
        bill_date: req.body?.bill_date,
        finalize: Boolean(req.body?.finalize),
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: meta.deviceName || undefined,
      });
      broadcastDataChange('purchases', 'convert_order', bill);
      if (bill.is_finalized) {
        broadcastDataChange('inventory', 'purchase', bill);
      }
      res.status(201).json(bill);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/purchases/invoices', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const bills = await purchaseService.getPurchaseInvoices(companyId);
      res.json(bills);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/purchases/invoices', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const bill = await purchaseService.createPurchaseInvoice(companyId, {
        ...req.body,
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: meta.deviceName || undefined,
      });
      documentArchiveService.archivePurchaseBill(companyId, bill).catch(() => {});
      broadcastDataChange('purchases', 'create_bill', bill);
      broadcastDataChange('inventory', 'purchase', bill);
      res.status(201).json(bill);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/purchases/invoices/:billId', async (req: Request, res: Response) => {
    try {
      const { companyId, billId } = getParams(req);
      await purchaseService.deletePurchaseInvoice(companyId, billId);
      broadcastDataChange('purchases', 'delete_bill', { id: billId });
      broadcastDataChange('inventory', 'purchase', { id: billId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/purchases/invoices/:billId/finalize', async (req: Request, res: Response) => {
    try {
      const { companyId, billId } = getParams(req);
      const bill = await purchaseService.finalizePurchaseInvoice(companyId, billId);
      broadcastDataChange('purchases', 'finalize_bill', bill);
      broadcastDataChange('inventory', 'purchase', bill);
      res.json(bill);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ===================== INVENTORY & WAREHOUSES =====================
  router.get('/companies/:companyId/inventory/warehouses', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const whs = await inventoryService.getWarehouses(companyId);
      res.json(whs);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/inventory/warehouses', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const wh = await inventoryService.createWarehouse(companyId, req.body);
      broadcastDataChange('inventory', 'warehouse', wh);
      res.status(201).json(wh);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/inventory/warehouses/:warehouseId', async (req: Request, res: Response) => {
    try {
      const { companyId, warehouseId } = getParams(req);
      const wh = await inventoryService.updateWarehouse(companyId, warehouseId, req.body);
      broadcastDataChange('inventory', 'warehouse', wh);
      res.json(wh);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/inventory/warehouses/:warehouseId', async (req: Request, res: Response) => {
    try {
      const { companyId, warehouseId } = getParams(req);
      await inventoryService.deleteWarehouse(companyId, warehouseId);
      broadcastDataChange('inventory', 'warehouse', { id: warehouseId });
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/inventory/balances', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const balances = await inventoryService.getStockBalances(companyId, req.query.warehouse_id as string);
      res.json(balances);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/inventory/transactions', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const txs = await inventoryService.getInventoryTransactions(companyId, {
        productId: req.query.product_id as string,
        warehouseId: req.query.warehouse_id as string,
        startDate: req.query.start_date as string,
        endDate: req.query.end_date as string,
      });
      res.json(txs);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/inventory/adjust', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      await inventoryService.recordStockAdjustment(companyId, req.body);
      broadcastDataChange('inventory', 'adjust', req.body);
      broadcastDataChange('products', 'stock');
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/inventory/transfer', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      await inventoryService.transferStock(companyId, req.body);
      broadcastDataChange('inventory', 'transfer', req.body);
      broadcastDataChange('products', 'stock');
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ===================== PAYMENTS =====================
  router.get('/companies/:companyId/payments/customer', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const payments = await paymentService.getCustomerPayments(companyId, req.query.customer_id as string);
      res.json(payments);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/payments/customer', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const payment = await paymentService.recordCustomerPayment(companyId, {
        ...req.body,
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: meta.deviceName || undefined,
      });
      broadcastDataChange('payments', 'create', payment);
      broadcastDataChange('invoices', 'payment');
      res.status(201).json(payment);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/payments/customer/:paymentId', async (req: Request, res: Response) => {
    try {
      const { companyId, paymentId } = getParams(req);
      const updated = await paymentService.updateCustomerPayment(companyId, paymentId, req.body);
      broadcastDataChange('payments', 'update', updated);
      broadcastDataChange('invoices', 'payment');
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/payments/customer/:paymentId', async (req: Request, res: Response) => {
    try {
      const { companyId, paymentId } = getParams(req);
      await paymentService.deleteCustomerPayment(companyId, paymentId);
      broadcastDataChange('payments', 'delete', { id: paymentId });
      broadcastDataChange('invoices', 'payment');
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/payments/supplier', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const payments = await paymentService.getSupplierPayments(companyId, req.query.supplier_id as string);
      res.json(payments);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/payments/supplier', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const meta = getRequestDeviceMeta(req);
      const payment = await paymentService.recordSupplierPayment(companyId, {
        ...req.body,
        created_by_device_id: meta.deviceId || undefined,
        created_by_device_name: meta.deviceName || undefined,
      });
      broadcastDataChange('payments', 'supplier', payment);
      broadcastDataChange('purchases', 'payment');
      res.status(201).json(payment);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/payments/supplier/:paymentId', async (req: Request, res: Response) => {
    try {
      const { companyId, paymentId } = getParams(req);
      const updated = await paymentService.updateSupplierPayment(companyId, paymentId, req.body);
      broadcastDataChange('payments', 'supplier', updated);
      broadcastDataChange('purchases', 'payment');
      res.json(updated);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/payments/supplier/:paymentId', async (req: Request, res: Response) => {
    try {
      const { companyId, paymentId } = getParams(req);
      await paymentService.deleteSupplierPayment(companyId, paymentId);
      broadcastDataChange('payments', 'supplier', { id: paymentId });
      broadcastDataChange('purchases', 'payment');
      res.json({ success: true });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ===================== REPORTS & DASHBOARD =====================
  router.get('/companies/:companyId/reports/dashboard', requireMenuAccess('dashboard'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const metrics = await reportService.getDashboardMetrics(companyId, {
        startDate: req.query.start_date as string,
        endDate: req.query.end_date as string,
      });
      res.json(metrics);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/reports/gst-sales', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const report = await reportService.getGstSalesReport(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.json(report);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/reports/tally-gstr1', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const report = await reportService.getTallyGstr1Report(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.json(report);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate Tally GSTR-1 report.');
    }
  });

  router.get('/companies/:companyId/reports/tally-gstr3b', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const report = await reportService.getTallyGstr3BReport(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.json(report);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate Tally GSTR-3B report.');
    }
  });

  router.get('/companies/:companyId/reports/tally-gstr2', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const report = await reportService.getTallyGstr2Report(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.json(report);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to generate Tally GSTR-2 report.');
    }
  });

  router.get('/companies/:companyId/reports/gstr1-excel', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const workbook = await reportService.exportGstr1ToExcel(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="GSTR1_${companyId}_${Date.now()}.xlsx"`);
      await workbook.xlsx.write(res);
      res.end();
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to export GSTR-1 Excel.');
    }
  });

  router.get('/companies/:companyId/reports/gstr1-json', requireMenuAccess('reports'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const json = await reportService.exportGstr1ToJson(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Content-Disposition', `attachment; filename="GSTR1_${companyId}_${Date.now()}.json"`);
      res.json(json);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to export GSTR-1 JSON.');
    }
  });

  router.get('/companies/:companyId/reports/staff-activity', requireMenuAccess(['work_summary', 'reports']), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const activity = await workstationService.getStaffActivityReport(
        companyId,
        req.query.start_date as string,
        req.query.end_date as string
      );
      res.json(activity);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load staff activity report.');
    }
  });

  // ===================== SOFTWARE ACTIVITY & AUDIT TRAIL (EXCLUSIVE TO OWNER / HOST) =====================
  router.get('/companies/:companyId/activity', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. The Activity Log is restricted to the Host computer and Owner Admin.' });
      }
      const { companyId } = getParams(req);
      const feed = await activityService.getActivityFeed(companyId, {
        staffName: req.query.staff as string,
        module: req.query.module as string,
        startDate: req.query.start_date as string,
        endDate: req.query.end_date as string,
        search: req.query.search as string,
        limit: req.query.limit ? Number(req.query.limit) : 500,
      });
      res.json(feed);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load software activity feed.');
    }
  });

  router.get('/companies/:companyId/activity/summary', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. The Activity Log is restricted to the Host computer and Owner Admin.' });
      }
      const { companyId } = getParams(req);
      const summary = await activityService.getActivitySummary(companyId);
      res.json(summary);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to load activity summary.');
    }
  });

  router.get('/companies/:companyId/activity/export-csv', async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Permission denied. Activity CSV export is restricted to the Host computer and Owner Admin.' });
      }
      const { companyId } = getParams(req);
      const feed = await activityService.getActivityFeed(companyId, { limit: 5000 });
      const headers = ['Timestamp', 'Date', 'Time', 'Staff Member', 'Module', 'Action', 'Document Number', 'Party Name', 'Amount (INR)', 'Details'];
      const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
      const rows = (Array.isArray(feed) ? feed : []).map((i: any) =>
        [
          escapeCsv(i.timestamp),
          escapeCsv(i.date),
          escapeCsv(i.time),
          escapeCsv(i.staff_name),
          escapeCsv(i.module),
          escapeCsv(i.action),
          escapeCsv(i.document_number),
          escapeCsv(i.party_name),
          escapeCsv(i.amount !== undefined && i.amount !== null ? i.amount : ''),
          escapeCsv(i.details),
        ].join(',')
      );
      const csv = [headers.join(','), ...rows].join('\n');
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="Software_Activity_Log_${new Date().toISOString().slice(0, 10)}.csv"`);
      res.send(csv);
    } catch (err: any) {
      sendInternalError(res, err, 'Failed to export activity CSV.');
    }
  });

  // ===================== LETTERHEADS =====================
  router.get('/companies/:companyId/letterheads', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const includeSystem = req.query.include_system !== 'false';
      const appliesToFilter = req.query.applies_to ? String(req.query.applies_to).toUpperCase() : undefined;
      const templates = await letterheadService.getTemplates(companyId, includeSystem, appliesToFilter);
      res.json(templates);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/letterheads', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const template = await letterheadService.createTemplate(companyId, req.body);
      res.status(201).json(template);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.put('/companies/:companyId/letterheads/:templateId', async (req: Request, res: Response) => {
    try {
      const { companyId, templateId } = getParams(req);
      const template = await letterheadService.updateTemplate(companyId, templateId, req.body);
      res.json(template);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.delete('/companies/:companyId/letterheads/:templateId', async (req: Request, res: Response) => {
    try {
      const { companyId, templateId } = getParams(req);
      await letterheadService.deleteTemplate(companyId, templateId);
      res.json({ success: true });
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/letterheads/analyze', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const analysis = await letterheadService.analyzeLetterhead(req.body.file_path, companyId);
      res.json(analysis);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/letterheads/analyze-file', uploadRateLimiter, upload.single('file'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const uploaded = req.file;
      if (!uploaded) {
        return res.status(400).json({ error: 'Please select a PDF, PNG, or JPG letterhead template file.' });
      }
      const saved = letterheadService.saveUploadedTemplateFile(companyId, uploaded.originalname, uploaded.buffer);
      const analysis = await letterheadService.analyzeLetterheadBuffer(
        uploaded.buffer,
        uploaded.originalname,
        saved.storedPath
      );
      res.json({
        ...analysis,
        stored_file_path: saved.storedPath,
        detected_file_type: saved.fileType,
        suggested_name: saved.cleanTitle,
      });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/companies/:companyId/letterheads/import', uploadRateLimiter, upload.single('file'), async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const uploaded = req.file;
      if (!uploaded) {
        return res.status(400).json({ error: 'Please select a PDF, PNG, or JPG template file to import.' });
      }
      const isDefault = req.body?.is_default === 'true' || req.body?.is_default === true;
      const autoDetect = req.body?.auto_detect !== 'false' && req.body?.auto_detect !== false;
      const orientation = req.body?.orientation === 'LANDSCAPE' || req.body?.orientation === 'PORTRAIT'
        ? req.body.orientation
        : undefined;
      const appliesTo =
        req.body?.applies_to === 'INVOICE' ||
        req.body?.applies_to === 'QUOTATION' ||
        req.body?.applies_to === 'LETTERHEAD' ||
        req.body?.applies_to === 'SLH' ||
        req.body?.applies_to === 'STAMP'
          ? req.body.applies_to
          : 'BOTH';

      const result = await letterheadService.importTemplateFile(
        companyId,
        { originalname: uploaded.originalname, buffer: uploaded.buffer },
        {
          name: req.body?.name,
          orientation,
          is_default: isDefault,
          auto_detect: autoDetect,
          applies_to: appliesTo,
        }
      );
      res.status(201).json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.get('/companies/:companyId/letterheads/:templateId/file', async (req: Request, res: Response) => {
    try {
      const { companyId, templateId } = getParams(req);
      const fileInfo = await letterheadService.getTemplateFile(companyId, templateId);
      const safeFileName = sanitizeFilenameSegment(fileInfo.fileName, 'template');
      const resolvedPath = path.resolve(fileInfo.filePath);
      res.setHeader('Content-Type', fileInfo.contentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
      res.sendFile(resolvedPath);
    } catch (err: any) {
      res.status(404).json({ error: err.message });
    }
  });

  // ===================== EXPORT & TEMPLATES =====================
  const autoSaveExportFile = async (companyId: string, filename: string, buffer: Buffer | Uint8Array) => {
    try {
      const compSettings = await db('company_settings').where({ company_id: companyId }).first();
      const appSettings = await db('app_settings').first();
      const targetDir = compSettings?.excel_export_save_path || appSettings?.excel_export_save_path;
      if (targetDir) {
        writeExportFileToSafeLocalDir(targetDir, filename, buffer);
      }
    } catch (saveErr) {
      console.warn(`[Export] Auto-save to local directory failed for ${filename}:`, saveErr);
    }
  };

  router.get('/companies/:companyId/export/customers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportCustomersToExcel(companyId);
      await autoSaveExportFile(companyId, 'Customers.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Customers.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/products', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportProductsToExcel(companyId);
      await autoSaveExportFile(companyId, 'Products.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Products.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/suppliers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportSuppliersToExcel(companyId);
      await autoSaveExportFile(companyId, 'Suppliers.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Suppliers.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/purchases', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportPurchasesToExcel(companyId);
      await autoSaveExportFile(companyId, 'Purchases.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Purchases.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/inventory', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportInventoryToExcel(companyId);
      await autoSaveExportFile(companyId, 'Inventory_Stock.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Inventory_Stock.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/payments-receivable', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportCustomerPaymentsToExcel(companyId);
      await autoSaveExportFile(companyId, 'Payments_Receivable.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Payments_Receivable.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/companies/:companyId/export/payments-suppliers', async (req: Request, res: Response) => {
    try {
      const { companyId } = getParams(req);
      const buffer = await importExportService.exportSupplierPaymentsToExcel(companyId);
      await autoSaveExportFile(companyId, 'Payments_To_Suppliers.xlsx', buffer);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Payments_To_Suppliers.xlsx"');
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/export/template/:category', async (req: Request, res: Response) => {
    try {
      const { category } = getParams(req);
      const validCategories = [
        'customers',
        'products',
        'suppliers',
        'purchases',
        'inventory',
        'payments-receivable',
        'payments-suppliers',
      ];
      if (!validCategories.includes(category)) {
        return res.status(400).json({ error: `Unsupported template category: ${category}` });
      }
      const { filename, buffer } = await importExportService.getImportTemplate(category as any);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/companies/:companyId/import/:category', uploadRateLimiter, upload.single('file'), async (req: Request, res: Response) => {
    try {
      const { companyId, category } = getParams(req);
      const validCategories = [
        'customers',
        'products',
        'suppliers',
        'purchases',
        'inventory',
        'payments-receivable',
        'payments-suppliers',
      ];
      if (!validCategories.includes(category)) {
        return res.status(400).json({ error: `Unsupported import category: ${category}` });
      }
      const uploaded = req.file;
      if (!uploaded) {
        return res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file to import.' });
      }
      const result = await importExportService.importFromFile(
        companyId,
        category as any,
        uploaded.buffer,
        uploaded.originalname
      );

      // Auto-save a safe copy of imported file to configured local directory
      try {
        const compSettings = await db('company_settings').where({ company_id: companyId }).first();
        const appSettings = await db('app_settings').first();
        const targetDir = compSettings?.excel_export_save_path || appSettings?.excel_export_save_path;
        if (targetDir) {
          const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
          const ext = path.extname(uploaded.originalname) || '.xlsx';
          const baseName = path.basename(uploaded.originalname, ext);
          const safeName = `imported_${baseName}_${timestamp}${ext}`;
          writeExportFileToSafeLocalDir(targetDir, safeName, uploaded.buffer);
        }
      } catch (saveErr) {
        console.warn('[Import] Auto-save imported file copy failed:', saveErr);
      }
      res.json(result);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  // ===================== BACKUP & RESTORE =====================
  router.get('/backups', requireMenuAccess('backup_restore'), async (req: Request, res: Response) => {
    try {
      const companyId = req.query.companyId ? String(req.query.companyId).trim() : '';
      const backups = await backupRestoreService.listBackups(companyId || undefined);
      res.json(backups);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.post('/backups', requireMenuAccess('backup_restore'), async (req: Request, res: Response) => {
    try {
      const companyId = req.body?.companyId ? String(req.body.companyId).trim() : '';
      const backup = companyId
        ? await backupRestoreService.createCompanyBackup(companyId)
        : await backupRestoreService.createFullBackup();
      res.status(201).json(backup);
    } catch (err: any) {
      sendInternalError(res, err);
    }
  });

  router.get('/backups/:filename/inspect', requireMenuAccess('backup_restore'), async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Backup inspection is restricted to the Host computer and Owner Admin.' });
      }
      const { filename } = getParams(req);
      const companyId = req.query.companyId ? String(req.query.companyId).trim() : '';
      const info = await backupRestoreService.inspectSavedBackup(filename, companyId || undefined);
      res.json(info);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/backups/inspect-upload', requireMenuAccess('backup_restore'), backupUpload.single('file'), async (req: Request, res: Response) => {
    const uploaded = req.file;
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Backup inspection is restricted to the Host computer and Owner Admin.' });
      }
      if (!uploaded) {
        return res.status(400).json({ error: 'Please select a .sqlite3 backup file.' });
      }
      const info = uploaded.path
        ? await backupRestoreService.inspectBackupFile(uploaded.path)
        : await backupRestoreService.inspectUploadedBuffer(uploaded.buffer);
      res.json(info);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    } finally {
      if (uploaded?.path && fs.existsSync(uploaded.path)) {
        try { fs.unlinkSync(uploaded.path); } catch {}
      }
    }
  });

  router.get('/backups/:filename/download', requireMenuAccess('backup_restore'), async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Backup download is restricted to the Host computer and Owner Admin.' });
      }
      const { filename } = getParams(req);
      const companyId = req.query.companyId ? String(req.query.companyId).trim() : '';
      const { filename: cleanName, filePath } = backupRestoreService.getDownloadableBackup(
        filename,
        companyId || undefined
      );
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${cleanName}"`);
      res.sendFile(filePath);
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  router.post('/backups/upload-restore', pinRateLimiter, backupUpload.single('file'), async (req: Request, res: Response) => {
    const uploaded = req.file;
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Database restore is restricted to the Host computer and Owner Admin.' });
      }
      if (!uploaded) {
        return res.status(400).json({ error: 'Please select a .sqlite3 backup file to restore.' });
      }
      const mode = req.body?.mode === 'INTO_COMPANY' ? 'INTO_COMPANY' : 'FULL_REPLACE';
      if (mode === 'FULL_REPLACE' && !isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        return res.status(403).json({ error: 'Full database replacement is only permitted from the host machine or by an Administrator.' });
      }
      const targetCompanyId = req.body?.targetCompanyId ? String(req.body.targetCompanyId) : undefined;
      const sourceCompanyId = req.body?.sourceCompanyId ? String(req.body.sourceCompanyId) : undefined;
      const summary = uploaded.path
        ? await backupRestoreService.restoreFromUploadedPath(uploaded.path, uploaded.originalname, {
            mode,
            targetCompanyId,
            sourceCompanyId,
          })
        : await backupRestoreService.restoreFromUploadedFile(uploaded.buffer, uploaded.originalname, {
            mode,
            targetCompanyId,
            sourceCompanyId,
          });
      res.json({ success: true, message: 'Database restored from uploaded backup file.', summary });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    } finally {
      if (uploaded?.path && fs.existsSync(uploaded.path)) {
        try { fs.unlinkSync(uploaded.path); } catch {}
      }
    }
  });

  router.post('/backups/restore', pinRateLimiter, async (req: Request, res: Response) => {
    try {
      if (!(await isHostOrAdmin(req))) {
        return res.status(403).json({ error: 'Database restore is restricted to the Host computer and Owner Admin.' });
      }
      const mode = req.body?.mode === 'INTO_COMPANY' ? 'INTO_COMPANY' : 'FULL_REPLACE';
      if (mode === 'FULL_REPLACE' && !isLoopbackRequest(req) && !req.authUser?.isAdmin) {
        return res.status(403).json({ error: 'Full database replacement is only permitted from the host machine or by an Administrator.' });
      }
      const targetCompanyId = req.body?.targetCompanyId ? String(req.body.targetCompanyId) : undefined;
      const sourceCompanyId = req.body?.sourceCompanyId ? String(req.body.sourceCompanyId) : undefined;
      const summary = await backupRestoreService.restoreFromBackup(req.body.filename, {
        mode,
        targetCompanyId,
        sourceCompanyId,
      });
      res.json({ success: true, message: 'Database restored successfully', summary });
    } catch (err: any) {
      res.status(400).json({ error: err.message });
    }
  });

  return router;
}
