import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import knex, { Knex } from 'knex';
import { runMigrations } from '../src/server/database/migrations';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';

let tmpDir = '';
let db: Knex;
let server: http.Server;
let baseUrl = '';

async function reqJson(
  method: string,
  endpoint: string,
  body?: any,
  token?: string,
  headers?: Record<string, string>
): Promise<{ status: number; data: any }> {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(headers || {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

describe('Central Host, Admin & Employee Parallel Multi-PC Settings & RBAC Suite', () => {
  let hostToken = '';
  let adminToken = '';
  let billingToken = '';
  let warehouseToken = '';
  let viewerToken = '';
  let companyId = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-parallel-pc-'));
    const dbPath = path.join(tmpDir, 'test.sqlite3');
    db = knex({
      client: 'sqlite3',
      connection: { filename: dbPath },
      useNullAsDefault: true,
    });
    await db.raw('PRAGMA journal_mode = WAL');
    await db.raw('PRAGMA foreign_keys = ON');
    await runMigrations(db);
    await seedInitialData(db);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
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
    if (server) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
    try {
      await db.destroy();
    } catch {
      // ignore
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  });

  it('1. Bootstraps Central Host with full all-round permissions and never marks Host as STAFF', async () => {
    const bs = await reqJson('POST', '/auth/bootstrap-admin', {
      full_name: 'Central Host Owner',
      employee_code: 'HOST-001',
      username: 'centralhost',
      password: 'HostPassword123!',
      device_id: 'HOST_LOCAL',
      device_name: 'Main Office Server',
    });
    expect(bs.status).toBe(201);
    expect(bs.data.session.role).toBe('CENTRAL_HOST');
    expect(bs.data.session.isCentralHost).toBe(true);
    expect(bs.data.session.isAdmin).toBe(true);
    hostToken = bs.data.token;

    // Verify /auth/me
    const me = await reqJson('GET', '/auth/me', undefined, hostToken);
    expect(me.status).toBe(200);
    expect(me.data.session.isCentralHost).toBe(true);
    expect(me.data.session.isAdmin).toBe(true);

    // Verify /workstations/me does NOT register Central Host as STAFF
    const wsMe = await reqJson('GET', '/workstations/me', undefined, hostToken, {
      'X-EIM-Device-Id': 'HOST_LOCAL',
      'X-EIM-Device-Name': 'Main Office Server',
      'X-EIM-Staff-Name': 'Central Host Owner',
    });
    expect(wsMe.status).toBe(200);
    expect(wsMe.data.workstation.is_admin).toBe(true);
    expect(wsMe.data.workstation.role).toBe('ADMIN');
    expect(wsMe.data.workstation.can_open_settings).toBe(true);

    // Central Host creates demo company + product + customer
    const compRes = await reqJson(
      'POST',
      '/companies',
      {
        name: 'Demo Enterprise Pvt Ltd',
        gstin: '27AABCU9603R1ZM',
        state: 'Maharashtra',
        state_code: '27',
        is_default: true,
      },
      hostToken
    );
    expect(compRes.status).toBe(201);
    companyId = compRes.data.id;

    // Central Host updates global & company settings
    const setRes = await reqJson(
      'PUT',
      '/settings',
      { theme: 'dark', show_company_selector_on_startup: false },
      hostToken
    );
    expect(setRes.status).toBe(200);
    expect(setRes.data.theme).toBe('dark');

    const compSetRes = await reqJson(
      'PUT',
      `/companies/${companyId}/settings`,
      { invoice_overdue_days: 45, quotation_validity_days: 60 },
      hostToken
    );
    expect(compSetRes.status).toBe(200);
    expect(Number(compSetRes.data.invoice_overdue_days)).toBe(45);
  });

  it('2. Creates Admin and multiple Employee accounts and logs them in concurrently from parallel PCs', async () => {
    const [adminCreate, billingCreate, warehouseCreate, viewerCreate] = await Promise.all([
      reqJson(
        'POST',
        '/employees',
        {
          full_name: 'Office Admin',
          employee_code: 'ADM-001',
          username: 'officeadmin',
          password: 'AdminPassword123!',
          role: 'ADMIN',
          is_admin: true,
        },
        hostToken
      ),
      reqJson(
        'POST',
        '/employees',
        {
          full_name: 'Ramesh Billing',
          employee_code: 'EMP-002',
          username: 'ramesh.billing',
          password: 'StaffPassword123!',
          role: 'BILLING',
          is_admin: false,
        },
        hostToken
      ),
      reqJson(
        'POST',
        '/employees',
        {
          full_name: 'Suresh Warehouse',
          employee_code: 'EMP-003',
          username: 'suresh.wh',
          password: 'StaffPassword123!',
          role: 'WAREHOUSE',
          is_admin: false,
        },
        hostToken
      ),
      reqJson(
        'POST',
        '/employees',
        {
          full_name: 'Anita Viewer',
          employee_code: 'EMP-004',
          username: 'anita.view',
          password: 'StaffPassword123!',
          role: 'VIEWER',
          is_admin: false,
        },
        hostToken
      ),
    ]);

    expect(adminCreate.status).toBe(201);
    expect(billingCreate.status).toBe(201);
    expect(warehouseCreate.status).toBe(201);
    expect(viewerCreate.status).toBe(201);

    // Parallel logins from 4 different simulated PCs
    const [adminLogin, billingLogin, warehouseLogin, viewerLogin] = await Promise.all([
      reqJson('POST', '/auth/login', {
        username: 'officeadmin',
        password: 'AdminPassword123!',
        device_id: 'PC-ADMIN-02',
        device_name: 'Admin Desk PC',
      }),
      reqJson('POST', '/auth/login', {
        username: 'ramesh.billing',
        password: 'StaffPassword123!',
        device_id: 'PC-BILLING-01',
        device_name: 'Billing Counter 1',
      }),
      reqJson('POST', '/auth/login', {
        username: 'suresh.wh',
        password: 'StaffPassword123!',
        device_id: 'PC-WAREHOUSE-01',
        device_name: 'Warehouse Terminal',
      }),
      reqJson('POST', '/auth/login', {
        username: 'anita.view',
        password: 'StaffPassword123!',
        device_id: 'PC-AUDIT-01',
        device_name: 'Audit Terminal',
      }),
    ]);

    expect(adminLogin.status).toBe(200);
    expect(adminLogin.data.session.isAdmin).toBe(true);
    expect(adminLogin.data.session.isCentralHost).toBe(false);
    adminToken = adminLogin.data.token;

    expect(billingLogin.status).toBe(200);
    expect(billingLogin.data.session.isAdmin).toBe(false);
    expect(billingLogin.data.session.isCentralHost).toBe(false);
    billingToken = billingLogin.data.token;

    expect(warehouseLogin.status).toBe(200);
    expect(warehouseLogin.data.session.isAdmin).toBe(false);
    warehouseToken = warehouseLogin.data.token;

    expect(viewerLogin.status).toBe(200);
    expect(viewerLogin.data.session.isAdmin).toBe(false);
    viewerToken = viewerLogin.data.token;
  });

  it('3. Enforces Admin = full Host privileges while Employees are restricted in parallel', async () => {
    const [
      adminPutSettings,
      adminGetWorkstations,
      adminGetEmployees,
      billingPutSettings,
      billingGetWorkstations,
      billingPostEmployee,
      warehousePutCompanySettings,
      viewerResetData,
      billingWorkstationMe,
      adminWorkstationMe,
    ] = await Promise.all([
      reqJson('PUT', '/settings', { theme: 'light' }, adminToken),
      reqJson('GET', '/workstations', undefined, adminToken),
      reqJson('GET', '/employees', undefined, adminToken),
      reqJson('PUT', '/settings', { operating_mode: 'LAN_HOST' }, billingToken),
      reqJson('GET', '/workstations', undefined, billingToken),
      reqJson('POST', '/employees', { full_name: 'Rogue', employee_code: 'EMP-999', username: 'rogue', password: 'Password123!' }, billingToken),
      reqJson('PUT', `/companies/${companyId}/settings`, { invoice_overdue_days: 99 }, warehouseToken),
      reqJson('POST', '/reset-all-data', { confirmation: 'RESET' }, viewerToken),
      reqJson('GET', '/workstations/me', undefined, billingToken, {
        'X-EIM-Device-Id': 'PC-BILLING-01',
        'X-EIM-Device-Name': 'Billing Counter 1',
      }),
      reqJson('GET', '/workstations/me', undefined, adminToken, {
        'X-EIM-Device-Id': 'PC-ADMIN-02',
        'X-EIM-Device-Name': 'Admin Desk PC',
      }),
    ]);

    // Admin has ALL privileges as Central Host
    expect(adminPutSettings.status).toBe(200);
    expect(adminPutSettings.data.theme).toBe('light');
    expect(adminGetWorkstations.status).toBe(200);
    expect(adminGetEmployees.status).toBe(200);
    expect(adminWorkstationMe.status).toBe(200);
    expect(adminWorkstationMe.data.workstation.is_admin).toBe(true);

    // Employees are strictly blocked from Admin/Host settings & controls
    expect(billingPutSettings.status).toBe(403);
    expect(billingGetWorkstations.status).toBe(403);
    expect(billingPostEmployee.status).toBe(403);
    expect(warehousePutCompanySettings.status).toBe(403);
    expect(viewerResetData.status).toBe(403);
    expect(billingWorkstationMe.status).toBe(200);
    expect(billingWorkstationMe.data.workstation.is_admin).toBe(false);
  });

  it('4. Protects Central Host account from being disabled or demoted even by an Admin', async () => {
    const emps = await reqJson('GET', '/employees', undefined, adminToken);
    expect(emps.status).toBe(200);
    const centralHost = emps.data.employees.find((e: any) => e.is_central_host);
    expect(centralHost).toBeTruthy();

    const disableHost = await reqJson(
      'POST',
      `/employees/${centralHost.id}/status`,
      { status: 'DISABLED' },
      adminToken
    );
    expect(disableHost.status).toBe(400);
  });

  it('5. Verifies live settings refresh across parallel PCs after update', async () => {
    const updated = await reqJson(
      'PUT',
      `/companies/${companyId}/settings`,
      { invoice_overdue_days: 15, quotation_validity_days: 20 },
      adminToken
    );
    expect(updated.status).toBe(200);

    // Parallel reads from Host, Admin, and Billing PCs immediately see the updated settings
    const [hostRead, adminRead, billingRead] = await Promise.all([
      reqJson('GET', `/companies/${companyId}/settings`, undefined, hostToken),
      reqJson('GET', `/companies/${companyId}/settings`, undefined, adminToken),
      reqJson('GET', `/companies/${companyId}/settings`, undefined, billingToken),
    ]);

    expect(Number(hostRead.data.invoice_overdue_days)).toBe(15);
    expect(Number(adminRead.data.invoice_overdue_days)).toBe(15);
    expect(Number(billingRead.data.invoice_overdue_days)).toBe(15);
  });

  it('6. Supports uploading a backup file during initial Central Host bootstrap and blocks repeat use', async () => {
    // Prepare a separate fresh server + DB and a valid backup SQLite file
    const freshDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-bootstrap-backup-'));
    const backupDbPath = path.join(freshDir, 'old_backup.sqlite3');
    const backupKnex = knex({ client: 'sqlite3', connection: { filename: backupDbPath }, useNullAsDefault: true });
    await runMigrations(backupKnex);
    await seedInitialData(backupKnex);
    await backupKnex('app_settings').update({ theme: 'dark', show_company_selector_on_startup: false });
    await backupKnex('companies').insert({
      id: 'comp-backup-1',
      name: 'Restored Backup Corp',
      legal_name: 'Restored Backup Corp Pvt Ltd',
      gstin: '27AABCU9603R1ZM',
      registered_address: '101 Backup Street',
      pin_code: '400001',
      phone: '9876543210',
      email: 'backup@corp.in',
      state: 'Maharashtra',
      state_code: '27',
      is_default: true,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    await backupKnex.destroy();

    const freshDbPath = path.join(freshDir, 'fresh_host.sqlite3');
    const freshDb = knex({ client: 'sqlite3', connection: { filename: freshDbPath }, useNullAsDefault: true });
    await freshDb.raw('PRAGMA journal_mode = WAL');
    await freshDb.raw('PRAGMA foreign_keys = ON');
    await runMigrations(freshDb);
    await seedInitialData(freshDb);

    const freshApp = express();
    freshApp.use(express.json({ limit: '5mb' }));
    freshApp.use('/api', createApiRouter(freshDb));
    let freshServer: http.Server | null = null;
    let freshUrl = '';

    try {
      await new Promise<void>((resolve) => {
        freshServer = freshApp.listen(0, '127.0.0.1', () => {
          const addr = freshServer!.address() as any;
          freshUrl = `http://127.0.0.1:${addr.port}/api`;
          resolve();
        });
      });

      const form = new FormData();
      const buf = fs.readFileSync(backupDbPath);
      form.append('file', new Blob([buf]), 'old_backup.sqlite3');
      form.append('full_name', 'Restored Host');
      form.append('employee_code', 'HOST-001');
      form.append('username', 'restoredhost');
      form.append('password', 'HostPass123!');

      const res = await fetch(`${freshUrl}/auth/bootstrap-with-backup`, {
        method: 'POST',
        body: form,
      });
      const data: any = await res.json();
      expect(res.status).toBe(201);
      expect(data.session.isCentralHost).toBe(true);
      expect(data.session.isAdmin).toBe(true);

      // Verify restored company and old settings are immediately present
      const [compRes, setRes] = await Promise.all([
        fetch(`${freshUrl}/companies`, { headers: { Authorization: `Bearer ${data.token}` } }).then((r) => r.json()),
        fetch(`${freshUrl}/settings`, { headers: { Authorization: `Bearer ${data.token}` } }).then((r) => r.json()),
      ]);
      expect(compRes.some((c: any) => c.name === 'Restored Backup Corp')).toBe(true);
      expect(setRes.theme).toBe('dark');

      // Second attempt must be rejected (403) since host is already bootstrapped
      const form2 = new FormData();
      form2.append('file', new Blob([buf]), 'old_backup.sqlite3');
      form2.append('full_name', 'Rogue');
      form2.append('employee_code', 'HOST-999');
      form2.append('username', 'roguehost');
      form2.append('password', 'HostPass123!');
      const res2 = await fetch(`${freshUrl}/auth/bootstrap-with-backup`, { method: 'POST', body: form2 });
      expect(res2.status).toBe(403);
    } finally {
      if (freshServer) await new Promise<void>((resolve) => freshServer!.close(() => resolve()));
      await freshDb.destroy().catch(() => {});
      fs.rmSync(freshDir, { recursive: true, force: true });
    }
  });
});
