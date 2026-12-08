// src/server/services/authService.ts - Centralized Employee Authentication, Sessions, RBAC & Sync Events
import crypto from 'crypto';
import { Knex } from 'knex';
import { v4 as uuidv4 } from 'uuid';
import {
  AppModuleKey,
  AuthenticatedEmployee,
  EmployeeLoginHistoryRecord,
  EmployeePermissions,
  EmployeeRecord,
  EmployeeRole,
  EmployeeSessionRecord,
  EmployeeStatus,
  HostMonitoringSummary,
  ModulePermissionSet,
  PermissionAction,
  SyncEventRecord,
} from '../../shared/types';

export const ALL_APP_MODULES: AppModuleKey[] = [
  'dashboard',
  'invoices',
  'quotations',
  'customers',
  'suppliers',
  'products',
  'inventory',
  'stock',
  'purchases',
  'reports',
  'settings',
  'employees',
  'backup_restore',
];

export const ALL_PERMISSION_ACTIONS: PermissionAction[] = [
  'view',
  'create',
  'edit',
  'delete',
  'approve',
  'export',
  'admin',
];

const SESSION_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const MAX_LOGIN_FAILURES = 5;
const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes

function emptyModulePermissions(defaultVal = false): ModulePermissionSet {
  return {
    view: defaultVal,
    create: defaultVal,
    edit: defaultVal,
    delete: defaultVal,
    approve: defaultVal,
    export: defaultVal,
    admin: defaultVal,
  };
}

export function buildEmptyPermissions(): EmployeePermissions {
  const perms = {} as EmployeePermissions;
  for (const mod of ALL_APP_MODULES) {
    perms[mod] = emptyModulePermissions(false);
  }
  return perms;
}

export function buildFullAdminPermissions(): EmployeePermissions {
  const perms = {} as EmployeePermissions;
  for (const mod of ALL_APP_MODULES) {
    perms[mod] = emptyModulePermissions(true);
  }
  return perms;
}

export function buildRolePresetPermissions(role: EmployeeRole): EmployeePermissions {
  const r = String(role || 'BILLING').toUpperCase();
  if (r === 'CENTRAL_HOST' || r === 'ADMIN') {
    return buildFullAdminPermissions();
  }
  const perms = buildEmptyPermissions();

  if (r === 'MANAGER') {
    const ops: AppModuleKey[] = [
      'dashboard',
      'invoices',
      'quotations',
      'customers',
      'suppliers',
      'products',
      'inventory',
      'stock',
      'purchases',
      'reports',
    ];
    for (const m of ops) {
      perms[m] = { view: true, create: true, edit: true, delete: true, approve: true, export: true, admin: false };
    }
    perms.settings = { view: true, create: false, edit: true, delete: false, approve: false, export: false, admin: false };
    return perms;
  }

  if (r === 'BILLING') {
    for (const m of ['dashboard', 'invoices', 'quotations', 'customers', 'products'] as AppModuleKey[]) {
      perms[m] = { view: true, create: true, edit: true, delete: false, approve: false, export: true, admin: false };
    }
    return perms;
  }

  if (r === 'ACCOUNTS') {
    for (const m of [
      'dashboard',
      'invoices',
      'quotations',
      'customers',
      'suppliers',
      'products',
      'purchases',
      'inventory',
      'stock',
      'reports',
    ] as AppModuleKey[]) {
      perms[m] = { view: true, create: true, edit: true, delete: false, approve: true, export: true, admin: false };
    }
    return perms;
  }

  if (r === 'WAREHOUSE') {
    for (const m of ['products', 'inventory', 'stock', 'purchases'] as AppModuleKey[]) {
      perms[m] = { view: true, create: true, edit: true, delete: false, approve: false, export: false, admin: false };
    }
    return perms;
  }

  // VIEWER
  for (const m of ['dashboard', 'reports'] as AppModuleKey[]) {
    perms[m] = { view: true, create: false, edit: false, delete: false, approve: false, export: true, admin: false };
  }
  return perms;
}

export function normalizePermissions(raw: any, isAdmin = false): EmployeePermissions {
  if (isAdmin) return buildFullAdminPermissions();
  const base = buildEmptyPermissions();
  if (!raw || typeof raw !== 'object') return base;
  for (const mod of ALL_APP_MODULES) {
    const src = raw[mod];
    if (src && typeof src === 'object') {
      base[mod] = {
        view: Boolean(src.view),
        create: Boolean(src.create),
        edit: Boolean(src.edit),
        delete: Boolean(src.delete),
        approve: Boolean(src.approve),
        export: Boolean(src.export),
        admin: Boolean(src.admin),
      };
    }
  }
  return base;
}

export function hashPassword(plainPassword: string): string {
  const password = String(plainPassword || '');
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters long.');
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const N = 16384;
  const r = 8;
  const p = 1;
  const derived = crypto.scryptSync(password, salt, 64, { N, r, p }).toString('hex');
  return `scrypt$${N}$${r}$${p}$${salt}$${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  try {
    const parts = String(storedHash || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const N = Number(parts[1]);
    const r = Number(parts[2]);
    const p = Number(parts[3]);
    const salt = parts[4];
    const expectedHex = parts[5];
    if (!salt || !expectedHex || !Number.isFinite(N) || !Number.isFinite(r) || !Number.isFinite(p)) {
      return false;
    }
    const derived = crypto.scryptSync(String(plainPassword || ''), salt, 64, { N, r, p });
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

export class AuthService {
  private loginFailures = new Map<string, { count: number; firstAttemptAt: number; lockedUntil?: number }>();

  constructor(private db: Knex) {}

  private getAttemptKey(username: string, ipAddress?: string): string {
    return `${String(username || '').trim().toLowerCase()}::${String(ipAddress || 'unknown').trim()}`;
  }

  private assertNotRateLimited(username: string, ipAddress?: string): void {
    const key = this.getAttemptKey(username, ipAddress);
    const entry = this.loginFailures.get(key);
    if (!entry) return;
    const now = Date.now();
    if (entry.lockedUntil && now < entry.lockedUntil) {
      const waitSec = Math.ceil((entry.lockedUntil - now) / 1000);
      throw new Error(`Too many failed login attempts. Account login temporarily locked for ${waitSec}s.`);
    }
    if (now - entry.firstAttemptAt > LOGIN_LOCKOUT_MS) {
      this.loginFailures.delete(key);
    }
  }

  private recordLoginFailure(username: string, ipAddress?: string): void {
    const key = this.getAttemptKey(username, ipAddress);
    const now = Date.now();
    const existing = this.loginFailures.get(key);
    if (!existing || now - existing.firstAttemptAt > LOGIN_LOCKOUT_MS) {
      this.loginFailures.set(key, { count: 1, firstAttemptAt: now });
      return;
    }
    existing.count += 1;
    if (existing.count >= MAX_LOGIN_FAILURES) {
      existing.lockedUntil = now + LOGIN_LOCKOUT_MS;
    }
  }

  private clearLoginFailures(username: string, ipAddress?: string): void {
    this.loginFailures.delete(this.getAttemptKey(username, ipAddress));
  }

  private mapEmployeeRow(row: any): EmployeeRecord {
    let parsedPerms: any = {};
    try {
      parsedPerms = typeof row.permissions_json === 'string' ? JSON.parse(row.permissions_json) : row.permissions_json;
    } catch {
      parsedPerms = {};
    }
    const roleUpper = String(row.role || '').toUpperCase();
    const isCentralHost = roleUpper === 'CENTRAL_HOST' || Boolean(row.created_by && row.created_by === row.id);
    const isAdmin = Boolean(isCentralHost || row.is_admin || roleUpper === 'ADMIN');
    return {
      id: row.id,
      employee_code: row.employee_code,
      full_name: row.full_name,
      username: row.username,
      designation: row.designation || null,
      role: isCentralHost ? 'CENTRAL_HOST' : row.role,
      status: (row.status || 'ACTIVE') as EmployeeStatus,
      permissions: normalizePermissions(parsedPerms, isAdmin),
      is_admin: isAdmin,
      is_central_host: isCentralHost,
      created_by: row.created_by || null,
      last_login_at: row.last_login_at || null,
      last_sync_at: row.last_sync_at || null,
      created_at: row.created_at,
      updated_at: row.updated_at,
    };
  }

  async needsBootstrap(): Promise<boolean> {
    const row = await this.db('employees').count('id as cnt').first();
    return Number((row as any)?.cnt || 0) === 0;
  }

  async bootstrapAdmin(input: {
    full_name: string;
    employee_code: string;
    username: string;
    password: string;
    designation?: string;
    device_id?: string;
    device_name?: string;
    ip_address?: string;
    user_agent?: string;
  }): Promise<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }> {
    const fullName = String(input.full_name || '').trim();
    const employeeCode = String(input.employee_code || '').trim().toUpperCase();
    const username = String(input.username || '').trim().toLowerCase();
    if (!fullName || !employeeCode || !username) {
      throw new Error('Full name, Employee ID, and Username are required.');
    }
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new Error('Username must be 3-40 characters (letters, numbers, dot, underscore, or hyphen).');
    }

    const now = new Date().toISOString();
    const id = uuidv4();
    const permissions = buildFullAdminPermissions();
    const passwordHash = hashPassword(input.password);

    await this.db.transaction(async (trx) => {
      const row = await trx('employees').count('id as cnt').first();
      if (Number((row as any)?.cnt || 0) > 0) {
        throw new Error('Host administrator account already exists. Please log in with your credentials.');
      }

      await trx('employees').insert({
        id,
        employee_code: employeeCode,
        full_name: fullName,
        username,
        password_hash: passwordHash,
        designation: String(input.designation || 'Central Host').trim(),
        role: 'CENTRAL_HOST',
        status: 'ACTIVE',
        is_admin: true,
        permissions_json: JSON.stringify(permissions),
        created_by: id,
        last_login_at: now,
        last_sync_at: now,
        created_at: now,
        updated_at: now,
      });
    });

    return this.createSessionForEmployee(id, {
      device_id: input.device_id || 'HOST_LOCAL',
      device_name: input.device_name || 'Host Server',
      ip_address: input.ip_address,
      user_agent: input.user_agent,
    });
  }

  async ensureCentralHostAfterBackupRestore(input: {
    full_name: string;
    employee_code: string;
    username: string;
    password: string;
    designation?: string;
    device_id?: string;
    device_name?: string;
    ip_address?: string;
    user_agent?: string;
  }): Promise<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }> {
    const fullName = String(input.full_name || '').trim();
    const employeeCode = String(input.employee_code || '').trim().toUpperCase();
    const username = String(input.username || '').trim().toLowerCase();
    if (!fullName || !employeeCode || !username) {
      throw new Error('Full name, Employee ID, and Username are required.');
    }
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new Error('Username must be 3-40 characters (letters, numbers, dot, underscore, or hyphen).');
    }

    const passwordHash = hashPassword(input.password);
    const now = new Date().toISOString();
    const permissions = buildFullAdminPermissions();

    // Revoke any stale sessions carried over inside the backup file
    await this.db('employee_sessions')
      .where({ status: 'ACTIVE' })
      .update({
        status: 'REVOKED',
        revoked_at: now,
        revoked_reason: 'Host initialized from backup file',
      })
      .catch(() => {});

    let targetId = '';
    const existingByUsername = await this.db('employees').whereRaw('LOWER(username) = ?', [username]).first();
    const existingCentralHost = await this.db('employees')
      .whereRaw("UPPER(role) = 'CENTRAL_HOST'")
      .orWhereRaw('created_by = id')
      .first();

    if (existingByUsername) {
      targetId = existingByUsername.id;
      await this.db('employees').where({ id: targetId }).update({
        full_name: fullName,
        password_hash: passwordHash,
        designation: String(input.designation || 'Central Host').trim(),
        role: 'CENTRAL_HOST',
        status: 'ACTIVE',
        is_admin: true,
        permissions_json: JSON.stringify(permissions),
        updated_at: now,
      });
    } else if (existingCentralHost) {
      targetId = existingCentralHost.id;
      await this.db('employees').where({ id: targetId }).update({
        full_name: fullName,
        username,
        password_hash: passwordHash,
        designation: String(input.designation || 'Central Host').trim(),
        role: 'CENTRAL_HOST',
        status: 'ACTIVE',
        is_admin: true,
        permissions_json: JSON.stringify(permissions),
        updated_at: now,
      });
    } else {
      targetId = uuidv4();
      const dupCode = await this.db('employees').whereRaw('UPPER(employee_code) = ?', [employeeCode]).first();
      const finalCode = dupCode ? `HOST-${Date.now().toString(36).slice(-4).toUpperCase()}` : employeeCode;
      await this.db('employees').insert({
        id: targetId,
        employee_code: finalCode,
        full_name: fullName,
        username,
        password_hash: passwordHash,
        designation: String(input.designation || 'Central Host').trim(),
        role: 'CENTRAL_HOST',
        status: 'ACTIVE',
        is_admin: true,
        permissions_json: JSON.stringify(permissions),
        created_by: targetId,
        last_login_at: now,
        last_sync_at: now,
        created_at: now,
        updated_at: now,
      });
    }

    return this.createSessionForEmployee(targetId, {
      device_id: input.device_id || 'HOST_LOCAL',
      device_name: input.device_name || 'Host Server',
      ip_address: input.ip_address,
      user_agent: input.user_agent,
    });
  }

  async login(input: {
    username: string;
    password: string;
    device_id?: string;
    device_name?: string;
    ip_address?: string;
    user_agent?: string;
  }): Promise<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }> {
    const username = String(input.username || '').trim().toLowerCase();
    const password = String(input.password || '');
    const ipAddress = String(input.ip_address || '').trim();
    const deviceId = String(input.device_id || 'desktop-client').trim().slice(0, 100);
    const deviceName = String(input.device_name || 'Employee PC').trim().slice(0, 120);

    if (!username || !password) {
      throw new Error('Username and password are required.');
    }

    this.assertNotRateLimited(username, ipAddress);

    const row = await this.db('employees').whereRaw('LOWER(username) = ?', [username]).first();
    const now = new Date().toISOString();

    if (!row || !verifyPassword(password, row.password_hash)) {
      this.recordLoginFailure(username, ipAddress);
      await this.db('employee_login_history').insert({
        id: uuidv4(),
        employee_id: row?.id || null,
        username,
        device_id: deviceId,
        device_name: deviceName,
        ip_address: ipAddress || null,
        success: false,
        failure_reason: 'Invalid username or password',
        created_at: now,
      });
      throw new Error('Invalid username or password.');
    }

    if (row.status !== 'ACTIVE') {
      await this.db('employee_login_history').insert({
        id: uuidv4(),
        employee_id: row.id,
        username,
        device_id: deviceId,
        device_name: deviceName,
        ip_address: ipAddress || null,
        success: false,
        failure_reason: `Account status is ${row.status}`,
        created_at: now,
      });
      throw new Error(
        row.status === 'DISABLED'
          ? 'Your account has been permanently disabled by the Host Administrator.'
          : row.status === 'REVOKED'
          ? 'Your access has been revoked by the Host Administrator.'
          : 'Your account is inactive. Contact the Host Administrator.'
      );
    }

    this.clearLoginFailures(username, ipAddress);
    return this.createSessionForEmployee(row.id, {
      device_id: deviceId,
      device_name: deviceName,
      ip_address: ipAddress,
      user_agent: input.user_agent,
    });
  }

  private async createSessionForEmployee(
    employeeId: string,
    meta: { device_id: string; device_name: string; ip_address?: string; user_agent?: string }
  ): Promise<{ employee: EmployeeRecord; token: string; session: AuthenticatedEmployee }> {
    const row = await this.db('employees').where({ id: employeeId }).first();
    if (!row) throw new Error('Employee not found.');

    const now = new Date().toISOString();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashSessionToken(rawToken);
    const sessionId = uuidv4();

    await this.db.transaction(async (trx) => {
      await trx('employee_sessions').insert({
        id: sessionId,
        employee_id: row.id,
        token_hash: tokenHash,
        device_id: meta.device_id,
        device_name: meta.device_name,
        ip_address: meta.ip_address || null,
        user_agent: meta.user_agent ? String(meta.user_agent).slice(0, 240) : null,
        status: 'ACTIVE',
        expires_at: expiresAt,
        last_seen_at: now,
        last_sync_at: now,
        created_at: now,
      });

      await trx('employees').where({ id: row.id }).update({
        last_login_at: now,
        last_sync_at: now,
        updated_at: now,
      });

      await trx('employee_login_history').insert({
        id: uuidv4(),
        employee_id: row.id,
        username: row.username,
        device_id: meta.device_id,
        device_name: meta.device_name,
        ip_address: meta.ip_address || null,
        success: true,
        failure_reason: null,
        created_at: now,
      });
    });

    const employee = this.mapEmployeeRow({ ...row, last_login_at: now, last_sync_at: now });
    const session: AuthenticatedEmployee = {
      employeeId: employee.id,
      employeeCode: employee.employee_code,
      username: employee.username,
      fullName: employee.full_name,
      designation: employee.designation,
      role: employee.role,
      isAdmin: employee.is_admin,
      isCentralHost: Boolean(employee.is_central_host),
      status: employee.status,
      permissions: employee.permissions,
      sessionId,
      deviceId: meta.device_id,
      deviceName: meta.device_name,
      expiresAt,
    };

    return { employee, token: rawToken, session };
  }

  async validateSessionToken(token: string): Promise<AuthenticatedEmployee | null> {
    if (!token) return null;
    const tokenHash = hashSessionToken(token);
    const row = await this.db('employee_sessions as s')
      .join('employees as e', 'e.id', 's.employee_id')
      .where('s.token_hash', tokenHash)
      .select(
        's.id as session_id',
        's.status as session_status',
        's.expires_at',
        's.device_id',
        's.device_name',
        's.last_seen_at',
        'e.*'
      )
      .first();

    if (!row) return null;
    if (row.session_status !== 'ACTIVE') return null;

    const nowMs = Date.now();
    const expMs = Date.parse(row.expires_at);
    if (!Number.isFinite(expMs) || nowMs >= expMs) {
      await this.db('employee_sessions')
        .where({ id: row.session_id })
        .update({ status: 'EXPIRED', revoked_at: new Date().toISOString(), revoked_reason: 'Token expired' });
      return null;
    }

    if (row.status !== 'ACTIVE') {
      await this.db('employee_sessions')
        .where({ id: row.session_id })
        .update({
          status: 'REVOKED',
          revoked_at: new Date().toISOString(),
          revoked_reason: `Employee status changed to ${row.status}`,
        });
      return null;
    }

    // Update last_seen_at at most once every 30 seconds to avoid write amplification
    const lastSeenMs = Date.parse(row.last_seen_at || '');
    if (!Number.isFinite(lastSeenMs) || nowMs - lastSeenMs > 30000) {
      await this.db('employee_sessions')
        .where({ id: row.session_id })
        .update({ last_seen_at: new Date(nowMs).toISOString() })
        .catch(() => {});
    }

    const emp = this.mapEmployeeRow(row);
    return {
      employeeId: emp.id,
      employeeCode: emp.employee_code,
      username: emp.username,
      fullName: emp.full_name,
      designation: emp.designation,
      role: emp.role,
      isAdmin: emp.is_admin,
      isCentralHost: Boolean(emp.is_central_host),
      status: emp.status,
      permissions: emp.permissions,
      sessionId: row.session_id,
      deviceId: row.device_id,
      deviceName: row.device_name,
      expiresAt: row.expires_at,
    };
  }

  async logoutSession(sessionId: string): Promise<void> {
    await this.db('employee_sessions').where({ id: sessionId }).update({
      status: 'REVOKED',
      revoked_at: new Date().toISOString(),
      revoked_reason: 'User logged out',
    });
  }

  async markSessionSynced(sessionId: string, employeeId: string): Promise<void> {
    const now = new Date().toISOString();
    await this.db('employee_sessions').where({ id: sessionId }).update({ last_sync_at: now, last_seen_at: now });
    await this.db('employees').where({ id: employeeId }).update({ last_sync_at: now });
  }

  async listEmployees(): Promise<EmployeeRecord[]> {
    const rows = await this.db('employees').orderBy('created_at', 'asc');
    return rows.map((r) => this.mapEmployeeRow(r));
  }

  async getEmployeeById(employeeId: string): Promise<EmployeeRecord | null> {
    const row = await this.db('employees').where({ id: employeeId }).first();
    return row ? this.mapEmployeeRow(row) : null;
  }

  async createEmployee(
    input: {
      full_name: string;
      employee_code: string;
      username: string;
      password: string;
      designation?: string;
      role?: EmployeeRole;
      status?: EmployeeStatus;
      is_admin?: boolean;
      permissions?: Partial<EmployeePermissions>;
    },
    createdByEmployeeId: string
  ): Promise<EmployeeRecord> {
    const fullName = String(input.full_name || '').trim();
    const employeeCode = String(input.employee_code || '').trim().toUpperCase();
    const username = String(input.username || '').trim().toLowerCase();
    if (!fullName || !employeeCode || !username) {
      throw new Error('Employee full name, Employee ID, and Username are required.');
    }
    if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
      throw new Error('Username must be 3-40 characters (letters, numbers, dot, underscore, or hyphen).');
    }

    const dupUser = await this.db('employees').whereRaw('LOWER(username) = ?', [username]).first();
    if (dupUser) throw new Error(`Username "${username}" is already in use.`);
    const dupCode = await this.db('employees').whereRaw('UPPER(employee_code) = ?', [employeeCode]).first();
    if (dupCode) throw new Error(`Employee ID "${employeeCode}" is already in use.`);

    const role = String(input.role || 'BILLING').toUpperCase();
    const isAdmin = Boolean(input.is_admin || role === 'ADMIN' || role === 'CENTRAL_HOST');
    const permissions = input.permissions
      ? normalizePermissions(input.permissions, isAdmin)
      : buildRolePresetPermissions(role);
    const passwordHash = hashPassword(input.password);
    const now = new Date().toISOString();
    const id = uuidv4();

    await this.db('employees').insert({
      id,
      employee_code: employeeCode,
      full_name: fullName,
      username,
      password_hash: passwordHash,
      designation: input.designation ? String(input.designation).trim() : null,
      role,
      status: input.status || 'ACTIVE',
      is_admin: isAdmin,
      permissions_json: JSON.stringify(permissions),
      created_by: createdByEmployeeId,
      created_at: now,
      updated_at: now,
    });

    const created = await this.getEmployeeById(id);
    if (!created) throw new Error('Failed to create employee.');
    return created;
  }

  async updateEmployee(
    employeeId: string,
    updates: {
      full_name?: string;
      employee_code?: string;
      username?: string;
      designation?: string | null;
      role?: EmployeeRole;
      status?: EmployeeStatus;
      is_admin?: boolean;
      permissions?: Partial<EmployeePermissions>;
    }
  ): Promise<EmployeeRecord> {
    const existing = await this.db('employees').where({ id: employeeId }).first();
    if (!existing) throw new Error('Employee not found.');

    const nextUsername = updates.username ? String(updates.username).trim().toLowerCase() : existing.username;
    const nextCode = updates.employee_code ? String(updates.employee_code).trim().toUpperCase() : existing.employee_code;

    if (nextUsername !== existing.username) {
      const dup = await this.db('employees').whereRaw('LOWER(username) = ?', [nextUsername]).whereNot({ id: employeeId }).first();
      if (dup) throw new Error(`Username "${nextUsername}" is already in use.`);
    }
    if (nextCode !== existing.employee_code) {
      const dup = await this.db('employees').whereRaw('UPPER(employee_code) = ?', [nextCode]).whereNot({ id: employeeId }).first();
      if (dup) throw new Error(`Employee ID "${nextCode}" is already in use.`);
    }

    const existingMapped = this.mapEmployeeRow(existing);
    const isExistingCentralHost = Boolean(existingMapped.is_central_host);
    if (isExistingCentralHost && updates.status && updates.status !== 'ACTIVE') {
      throw new Error('The primary Central Host account cannot be disabled or revoked.');
    }

    const nextRole = isExistingCentralHost
      ? 'CENTRAL_HOST'
      : updates.role
      ? String(updates.role).toUpperCase()
      : existing.role;
    const nextIsAdmin = isExistingCentralHost
      ? true
      : Boolean((updates.is_admin !== undefined ? updates.is_admin : existing.is_admin) || nextRole === 'ADMIN');
    const existingPerms = existingMapped.permissions;
    const nextPerms = isExistingCentralHost || nextIsAdmin
      ? buildFullAdminPermissions()
      : updates.permissions
      ? normalizePermissions(updates.permissions, false)
      : existingPerms;
    const nextStatus = isExistingCentralHost ? 'ACTIVE' : ((updates.status || existing.status) as EmployeeStatus);
    const now = new Date().toISOString();

    await this.db('employees').where({ id: employeeId }).update({
      full_name: updates.full_name !== undefined ? String(updates.full_name).trim() : existing.full_name,
      employee_code: nextCode,
      username: nextUsername,
      designation: updates.designation !== undefined ? (updates.designation ? String(updates.designation).trim() : null) : existing.designation,
      role: nextRole,
      status: nextStatus,
      is_admin: nextIsAdmin,
      permissions_json: JSON.stringify(nextPerms),
      updated_at: now,
    });

    if (nextStatus !== 'ACTIVE') {
      await this.terminateEmployeeSessions(employeeId, `Account status set to ${nextStatus}`);
    }

    const updated = await this.getEmployeeById(employeeId);
    if (!updated) throw new Error('Employee not found after update.');
    return updated;
  }

  async resetEmployeePassword(employeeId: string, newPassword: string): Promise<void> {
    const existing = await this.db('employees').where({ id: employeeId }).first();
    if (!existing) throw new Error('Employee not found.');
    const passwordHash = hashPassword(newPassword);
    await this.db('employees').where({ id: employeeId }).update({
      password_hash: passwordHash,
      updated_at: new Date().toISOString(),
    });
    await this.terminateEmployeeSessions(employeeId, 'Password reset by administrator');
  }

  async changeOwnPassword(
    employeeId: string,
    currentPassword: string,
    newPassword: string,
    excludeSessionId?: string
  ): Promise<void> {
    const existing = await this.db('employees').where({ id: employeeId }).first();
    if (!existing) throw new Error('Employee not found.');
    if (!verifyPassword(currentPassword, existing.password_hash)) {
      throw new Error('Current password is incorrect.');
    }
    const passwordHash = hashPassword(newPassword);
    await this.db('employees').where({ id: employeeId }).update({
      password_hash: passwordHash,
      updated_at: new Date().toISOString(),
    });
    await this.terminateEmployeeSessions(employeeId, 'Password changed by employee', excludeSessionId);
  }

  async setEmployeeStatus(employeeId: string, status: EmployeeStatus, reason?: string): Promise<EmployeeRecord> {
    const updated = await this.updateEmployee(employeeId, { status });
    if (status !== 'ACTIVE') {
      await this.terminateEmployeeSessions(employeeId, reason || `Account ${status.toLowerCase()} by administrator`);
    }
    return updated;
  }

  async terminateSession(sessionId: string, reason = 'Terminated by administrator'): Promise<string | null> {
    const row = await this.db('employee_sessions').where({ id: sessionId }).first();
    if (!row) return null;
    await this.db('employee_sessions').where({ id: sessionId }).update({
      status: 'REVOKED',
      revoked_at: new Date().toISOString(),
      revoked_reason: reason,
    });
    return row.employee_id;
  }

  async terminateEmployeeSessions(
    employeeId: string,
    reason = 'Revoked by administrator',
    excludeSessionId?: string
  ): Promise<number> {
    let q = this.db('employee_sessions').where({ employee_id: employeeId, status: 'ACTIVE' });
    if (excludeSessionId) {
      q = q.whereNot({ id: excludeSessionId });
    }
    return q.update({
      status: 'REVOKED',
      revoked_at: new Date().toISOString(),
      revoked_reason: reason,
    });
  }

  async listSessions(connectedSessionIds?: Set<string>): Promise<EmployeeSessionRecord[]> {
    const rows = await this.db('employee_sessions as s')
      .join('employees as e', 'e.id', 's.employee_id')
      .select(
        's.id',
        's.employee_id',
        'e.employee_code',
        'e.full_name',
        'e.username',
        'e.role',
        's.device_id',
        's.device_name',
        's.ip_address',
        's.status',
        's.expires_at',
        's.last_seen_at',
        's.last_sync_at',
        's.created_at',
        's.revoked_at',
        's.revoked_reason'
      )
      .orderBy('s.created_at', 'desc')
      .limit(200);

    return rows.map((r) => ({
      ...r,
      is_connected: connectedSessionIds ? connectedSessionIds.has(r.id) : false,
    }));
  }

  async listLoginHistory(limit = 100): Promise<EmployeeLoginHistoryRecord[]> {
    const rows = await this.db('employee_login_history as h')
      .leftJoin('employees as e', 'e.id', 'h.employee_id')
      .select(
        'h.id',
        'h.employee_id',
        'h.username',
        'e.full_name',
        'e.employee_code',
        'h.device_id',
        'h.device_name',
        'h.ip_address',
        'h.success',
        'h.failure_reason',
        'h.created_at'
      )
      .orderBy('h.created_at', 'desc')
      .limit(limit);

    return rows.map((r) => ({
      ...r,
      success: Boolean(r.success),
    }));
  }

  async recordSyncEvent(input: {
    company_id?: string | null;
    employee_id?: string | null;
    device_id?: string | null;
    entity: string;
    action: string;
    record_id?: string | null;
    idempotency_key?: string | null;
    payload?: any;
  }): Promise<{ duplicate: boolean; event: SyncEventRecord }> {
    if (input.idempotency_key) {
      const existing = await this.db('sync_events').where({ idempotency_key: input.idempotency_key }).first();
      if (existing) {
        return { duplicate: true, event: existing };
      }
    }

    const row = {
      id: uuidv4(),
      company_id: input.company_id || null,
      employee_id: input.employee_id || null,
      device_id: input.device_id || null,
      entity: input.entity,
      action: input.action,
      record_id: input.record_id || null,
      idempotency_key: input.idempotency_key || null,
      payload_json: input.payload ? JSON.stringify(input.payload) : null,
      created_at: new Date().toISOString(),
    };
    await this.db('sync_events').insert(row);
    return { duplicate: false, event: row };
  }

  async listSyncEvents(companyId?: string | null, since?: string, limit = 100): Promise<SyncEventRecord[]> {
    let query = this.db('sync_events as se')
      .leftJoin('employees as e', 'e.id', 'se.employee_id')
      .select(
        'se.id',
        'se.company_id',
        'se.employee_id',
        'e.full_name as employee_name',
        'se.device_id',
        'se.entity',
        'se.action',
        'se.record_id',
        'se.idempotency_key',
        'se.created_at'
      );

    if (companyId) query = query.where('se.company_id', companyId);
    if (since) query = query.where('se.created_at', '>', since);

    return query.orderBy('se.created_at', 'desc').limit(limit);
  }

  async getMonitoringSummary(connectedEmployeeIds: Set<string>, connectedSessionIds: Set<string>): Promise<HostMonitoringSummary> {
    const employees = await this.db('employees').select('id', 'status');
    const activeSessionsRow = await this.db('employee_sessions').where({ status: 'ACTIVE' }).count('id as cnt').first();
    const devicesRow = await this.db('employee_sessions').countDistinct('device_id as cnt').first();
    const syncRow = await this.db('sync_events').count('id as cnt').first();

    const totalEmployees = employees.length;
    const activeEmployees = employees.filter((e) => e.status === 'ACTIVE').length;
    const inactiveEmployees = totalEmployees - activeEmployees;
    const connectedEmployees = employees.filter((e) => e.status === 'ACTIVE' && connectedEmployeeIds.has(e.id)).length;
    const disconnectedEmployees = Math.max(0, activeEmployees - connectedEmployees);

    return {
      total_employees: totalEmployees,
      active_employees: activeEmployees,
      inactive_employees: inactiveEmployees,
      connected_employees: connectedEmployees,
      disconnected_employees: disconnectedEmployees,
      active_sessions: Math.max(connectedSessionIds.size, Number((activeSessionsRow as any)?.cnt || 0)),
      registered_devices: Number((devicesRow as any)?.cnt || 0),
      recent_sync_count: Number((syncRow as any)?.cnt || 0),
    };
  }
}
