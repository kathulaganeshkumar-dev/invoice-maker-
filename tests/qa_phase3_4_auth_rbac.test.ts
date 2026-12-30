import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';

async function reqJson(
  method: string,
  urlPath: string,
  body?: any,
  token?: string
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers['Authorization'] = `Bearer ${token}`;
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload).toString();
    }
    const req = http.request(`${baseUrl}${urlPath}`, { method, headers }, (res) => {
      let raw = '';
      res.on('data', (c) => (raw += c.toString()));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode || 0, body: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode || 0, body: raw });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Phase 3 & 4: Setup Wizard, Employee Auth, Sessions & Granular RBAC', () => {
  let adminToken = '';
  let companyId = '';
  let billingToken = '';
  let warehouseToken = '';
  let viewerToken = '';
  let viewerId = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-qa-auth-'));
    process.env.APP_DATA_DIR = tmpDir;
    const db = await initDatabase({ type: 'sqlite', sqlitePath: path.join(tmpDir, 'test.sqlite3') });
    await seedInitialData(db);

    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter(db));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Phase 3: Setup wizard detects fresh DB, blocks bypass, validates fields, and prevents duplicate Super Admin', async () => {
    const status1 = await reqJson('GET', '/auth/bootstrap-status');
    expect(status1.status).toBe(200);
    expect(status1.body.needsBootstrap).toBe(true);

    // Setup cannot be bypassed
    expect((await reqJson('GET', '/companies')).status).toBe(401);
    expect((await reqJson('GET', '/settings')).status).toBe(401);
    expect((await reqJson('GET', '/employees')).status).toBe(401);

    // Empty fields rejected
    expect((await reqJson('POST', '/auth/bootstrap-admin', {})).status).toBe(400);
    // Invalid username rejected
    expect(
      (
        await reqJson('POST', '/auth/bootstrap-admin', {
          full_name: 'Admin',
          employee_code: 'ADM-1',
          username: 'a',
          password: 'Password123',
        })
      ).status
    ).toBe(400);
    // Weak password rejected
    expect(
      (
        await reqJson('POST', '/auth/bootstrap-admin', {
          full_name: 'Admin',
          employee_code: 'ADM-1',
          username: 'superadmin',
          password: '123',
        })
      ).status
    ).toBe(400);

    // Valid bootstrap succeeds
    const boot = await reqJson('POST', '/auth/bootstrap-admin', {
      full_name: 'Super Admin',
      employee_code: 'ADM-001',
      username: 'superadmin',
      password: 'AdminPassword123!',
    });
    expect(boot.status).toBe(201);
    expect(boot.body.token).toBeTruthy();
    expect(boot.body.employee.password_hash).toBeUndefined();
    expect(boot.body.session.isAdmin).toBe(true);
    adminToken = boot.body.token;

    // Duplicate Super Admin blocked
    const dupBoot = await reqJson('POST', '/auth/bootstrap-admin', {
      full_name: 'Rogue Admin',
      employee_code: 'ADM-002',
      username: 'rogueadmin',
      password: 'RoguePassword123!',
    });
    expect(dupBoot.status).toBe(400);
    expect((await reqJson('GET', '/auth/bootstrap-status')).body.needsBootstrap).toBe(false);

    // Create test company as Admin
    const comp = await reqJson(
      'POST',
      '/companies',
      { name: 'QA Test Enterprises', legal_name: 'QA Test Enterprises Pvt Ltd', state_code: '27', state_name: 'Maharashtra' },
      adminToken
    );
    expect(comp.status).toBe(201);
    companyId = comp.body.id;
  });

  it('Phase 4: Enforces login validation, 5-attempt lockout, and multi-role RBAC across API endpoints', async () => {
    // Create Billing, Warehouse, Viewer employees
    const bRes = await reqJson(
      'POST',
      '/employees',
      { employee_code: 'EMP-B1', full_name: 'Billing User', username: 'billing1', password: 'UserPass123!', role: 'BILLING' },
      adminToken
    );
    expect(bRes.status).toBe(201);

    const wRes = await reqJson(
      'POST',
      '/employees',
      { employee_code: 'EMP-W1', full_name: 'Warehouse User', username: 'warehouse1', password: 'UserPass123!', role: 'WAREHOUSE' },
      adminToken
    );
    expect(wRes.status).toBe(201);

    const vRes = await reqJson(
      'POST',
      '/employees',
      { employee_code: 'EMP-V1', full_name: 'Viewer User', username: 'viewer1', password: 'UserPass123!', role: 'VIEWER' },
      adminToken
    );
    expect(vRes.status).toBe(201);
    viewerId = vRes.body.employee.id;

    // Empty / invalid login
    expect((await reqJson('POST', '/auth/login', { username: '', password: '' })).status).toBe(401);
    expect((await reqJson('POST', '/auth/login', { username: 'viewer1', password: 'WrongPassword' })).status).toBe(401);

    // Lockout after 5 failed attempts on billing1
    for (let i = 0; i < 5; i++) {
      await reqJson('POST', '/auth/login', { username: 'billing1', password: 'WrongPassword' });
    }
    const locked = await reqJson('POST', '/auth/login', { username: 'billing1', password: 'UserPass123!' });
    expect(locked.status).toBe(429);

    // Login Warehouse & Viewer
    const wLogin = await reqJson('POST', '/auth/login', { username: 'warehouse1', password: 'UserPass123!' });
    expect(wLogin.status).toBe(200);
    warehouseToken = wLogin.body.token;

    const vLogin = await reqJson('POST', '/auth/login', { username: 'viewer1', password: 'UserPass123!' });
    expect(vLogin.status).toBe(200);
    viewerToken = vLogin.body.token;

    // Login another billing user (create billing2 to avoid lockout)
    await reqJson(
      'POST',
      '/employees',
      { employee_code: 'EMP-B2', full_name: 'Billing Two', username: 'billing2', password: 'UserPass123!', role: 'BILLING' },
      adminToken
    );
    billingToken = (await reqJson('POST', '/auth/login', { username: 'billing2', password: 'UserPass123!' })).body.token;

    // VIEWER cannot mutate ANY business data or view admin logs
    expect((await reqJson('POST', '/companies', { name: 'Hack Co' }, viewerToken)).status).toBe(403);
    expect((await reqJson('PUT', '/settings', { theme: 'dark' }, viewerToken)).status).toBe(403);
    expect((await reqJson('GET', '/employees', undefined, viewerToken)).status).toBe(403);
    expect((await reqJson('GET', `/companies/${companyId}/activity`, undefined, viewerToken)).status).toBe(403);
    expect((await reqJson('POST', `/companies/${companyId}/invoices`, {}, viewerToken)).status).toBe(403);
    expect((await reqJson('POST', `/companies/${companyId}/purchases/orders`, {}, viewerToken)).status).toBe(403);
    expect((await reqJson('POST', `/companies/${companyId}/customers`, { name: 'X' }, viewerToken)).status).toBe(403);
    expect((await reqJson('POST', `/companies/${companyId}/payments/customer`, {}, viewerToken)).status).toBe(403);

    // WAREHOUSE can read inventory/purchases, but cannot create invoices or manage employees
    expect((await reqJson('GET', `/companies/${companyId}/inventory/balances`, undefined, warehouseToken)).status).toBe(200);
    expect((await reqJson('GET', `/companies/${companyId}/purchases/orders`, undefined, warehouseToken)).status).toBe(200);
    expect((await reqJson('POST', `/companies/${companyId}/invoices`, {}, warehouseToken)).status).toBe(403);
    expect((await reqJson('GET', '/employees', undefined, warehouseToken)).status).toBe(403);

    // BILLING can read customers, cannot delete customers or access backups/employees
    expect((await reqJson('GET', `/companies/${companyId}/customers`, undefined, billingToken)).status).toBe(200);
    expect((await reqJson('DELETE', `/companies/${companyId}/customers/nonexistent`, undefined, billingToken)).status).toBe(403);
    expect((await reqJson('GET', '/backups', undefined, billingToken)).status).toBe(403);
    expect((await reqJson('GET', '/employees', undefined, billingToken)).status).toBe(403);
  });

  it('Phase 4: Enforces password change verification, session revocation on disable, and logout invalidation', async () => {
    // Wrong current password rejected
    const badPwd = await reqJson(
      'POST',
      '/auth/change-password',
      { current_password: 'WrongPassword', new_password: 'NewPassword123!' },
      viewerToken
    );
    expect(badPwd.status).toBe(400);

    // Create a second session for viewer1 so we can verify current session stays signed in while other sessions are revoked
    const vOtherLogin = await reqJson('POST', '/auth/login', { username: 'viewer1', password: 'UserPass123!', device_id: 'viewer-other' });
    expect(vOtherLogin.status).toBe(200);
    const otherViewerToken = vOtherLogin.body.token;

    // Valid password change keeps current session active and revokes other sessions
    const goodPwd = await reqJson(
      'POST',
      '/auth/change-password',
      { current_password: 'UserPass123!', new_password: 'NewPassword123!' },
      viewerToken
    );
    expect(goodPwd.status).toBe(200);
    expect((await reqJson('GET', '/auth/me', undefined, viewerToken)).status).toBe(200);
    expect((await reqJson('GET', '/auth/me', undefined, otherViewerToken)).status).toBe(401);

    // Re-login with new password
    const vLogin2 = await reqJson('POST', '/auth/login', { username: 'viewer1', password: 'NewPassword123!' });
    expect(vLogin2.status).toBe(200);
    const viewerToken2 = vLogin2.body.token;

    // Disabling employee revokes active session and blocks login
    const disableRes = await reqJson('POST', `/employees/${viewerId}/status`, { status: 'DISABLED' }, adminToken);
    expect(disableRes.status).toBe(200);
    expect((await reqJson('GET', '/auth/me', undefined, viewerToken2)).status).toBe(401);
    expect((await reqJson('POST', '/auth/login', { username: 'viewer1', password: 'NewPassword123!' })).status).toBe(403);

    // Logout invalidates session
    expect((await reqJson('POST', '/auth/logout', {}, billingToken)).status).toBe(200);
    expect((await reqJson('GET', '/auth/me', undefined, billingToken)).status).toBe(401);
  });
});
