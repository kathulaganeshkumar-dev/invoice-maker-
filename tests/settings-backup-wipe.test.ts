// tests/settings-backup-wipe.test.ts - Comprehensive Integration Tests for All Settings, Host Config, Staff Passwords, Backup, Restore & Factory Wipe
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import express from 'express';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import knex, { Knex } from 'knex';
import { runMigrations } from '../src/server/database/migrations';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';

let db: Knex;
let server: http.Server;
let baseUrl = '';
let tempDir = '';
let dbPath = '';
let prevAppDataDir: string | undefined;

async function apiCall(
  endpoint: string,
  opts: { method?: string; token?: string; body?: any; headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.headers || {}),
    },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { status: res.status, data };
}

beforeAll(async () => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim_settings_test_'));
  prevAppDataDir = process.env.APP_DATA_DIR;
  process.env.APP_DATA_DIR = tempDir;

  dbPath = path.join(tempDir, 'test_settings.sqlite3');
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
  if (server) {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  if (db) {
    await db.destroy();
  }
  if (prevAppDataDir !== undefined) {
    process.env.APP_DATA_DIR = prevAppDataDir;
  } else {
    delete process.env.APP_DATA_DIR;
  }
  if (tempDir && fs.existsSync(tempDir)) {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('All Settings, Backup, Restore & Factory Wipe Suite', () => {
  let adminToken = '';
  let companyId = '';
  let backupFilename = '';

  it('bootstraps admin and creates company + baseline data', async () => {
    const bs = await apiCall('/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        full_name: 'Settings Admin',
        employee_code: 'EMP-001',
        username: 'settingsadmin',
        password: 'AdminPassword@123',
      },
    });
    expect(bs.status).toBe(201);
    adminToken = bs.data.token;

    const comp = await apiCall('/companies', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Settings Test Pvt Ltd',
        registered_address: 'Mumbai',
        state: 'Maharashtra',
        state_code: '27',
        gstin: '27AABCU9603R1ZM',
      },
    });
    expect(comp.status).toBe(201);
    companyId = comp.data.id;
  });

  it('updates Document Settings, Inventory Settings, Other Terms, and Numbering Sequences', async () => {
    const appSet = await apiCall('/settings', {
      method: 'PUT',
      token: adminToken,
      body: { theme: 'dark', invoice_save_path: path.join(tempDir, 'invoices') },
    });
    expect(appSet.status).toBe(200);
    expect(appSet.data.theme).toBe('dark');

    const compSet = await apiCall(`/companies/${companyId}/settings`, {
      method: 'PUT',
      token: adminToken,
      body: {
        overdue_days_threshold: 15,
        allow_negative_stock: true,
        stock_valuation_method: 'WEIGHTED_AVERAGE',
      },
    });
    expect(compSet.status).toBe(200);
    expect(compSet.data.allow_negative_stock).toBeTruthy();

    const term = await apiCall(`/companies/${companyId}/terms-points`, {
      method: 'POST',
      token: adminToken,
      body: { text: 'Validity: 15 Days.', doc_type: 'QUOTATION' },
    });
    expect(term.status).toBe(201);

    const seqs = await apiCall(`/companies/${companyId}/sequences`, { token: adminToken });
    expect(seqs.status).toBe(200);
    expect(Array.isArray(seqs.data)).toBe(true);
    if (seqs.data.length > 0) {
      const seqUpdate = await apiCall(`/companies/${companyId}/sequences/${seqs.data[0].id}`, {
        method: 'PUT',
        token: adminToken,
        body: { prefix: 'TEST/' },
      });
      expect(seqUpdate.status).toBe(200);
    }
  });

  it('saves Host Network Settings, creates Staff with Password, edits Staff Password, and changes Admin Password', async () => {
    const saveLan = await apiCall('/system/lan-config', {
      method: 'POST',
      token: adminToken,
      body: { role: 'LAN_HOST', hostIp: '', port: 4200, minimizeToTray: true, autoStartOnBoot: false },
    });
    expect(saveLan.status).toBe(200);
    expect(saveLan.data.config.role).toBe('LAN_HOST');

    const getLan = await apiCall('/system/lan-config', { token: adminToken });
    expect(getLan.status).toBe(200);
    expect(getLan.data.config.role).toBe('LAN_HOST');

    // Create Staff with Password
    const staffRes = await apiCall('/workstations/staff', {
      method: 'POST',
      token: adminToken,
      body: {
        staff_name: 'Arun',
        username: 'arun',
        password: 'ArunPassword1',
        allowed_menus: ['invoices', 'customers'],
        can_open_settings: false,
        is_admin: false,
      },
    });
    expect(staffRes.status).toBe(201);
    const deviceId = staffRes.data.workstation.device_id;

    // Arun logs in with initial password
    const arunLogin1 = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'arun', password: 'ArunPassword1' },
    });
    expect(arunLogin1.status).toBe(200);

    // Admin edits Arun's password in Settings
    const wsUpdate = await apiCall(`/workstations/${encodeURIComponent(deviceId)}`, {
      method: 'PUT',
      token: adminToken,
      body: {
        device_name: 'Arun',
        is_admin: false,
        allowed_menus: ['invoices', 'customers', 'quotations'],
        can_open_settings: false,
        new_password: 'ArunPassword2',
      },
    });
    expect(wsUpdate.status).toBe(200);

    // Arun's old password fails, new password succeeds
    const arunFail = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'arun', password: 'ArunPassword1' },
    });
    expect(arunFail.status).toBe(401);

    const arunLogin2 = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'arun', password: 'ArunPassword2' },
    });
    expect(arunLogin2.status).toBe(200);

    // Admin changes own password and logs back in
    const chPwd = await apiCall('/auth/change-password', {
      method: 'POST',
      token: adminToken,
      body: { current_password: 'AdminPassword@123', new_password: 'NewAdminPassword@456' },
    });
    expect(chPwd.status).toBe(200);

    const relogin = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'settingsadmin', password: 'NewAdminPassword@456' },
    });
    expect(relogin.status).toBe(200);
    adminToken = relogin.data.token;
  });

  it('checks Diagnostics, Version, Auto-Backup, Full Backup, and Full Restore', async () => {
    const diag = await apiCall('/system/diagnostics', { token: adminToken });
    expect(diag.status).toBe(200);

    const ver = await apiCall('/system/version', { token: adminToken });
    expect(ver.status).toBe(200);

    const abGet = await apiCall('/backups/auto-backup/settings', { token: adminToken });
    expect(abGet.status).toBe(200);

    const abPut = await apiCall('/backups/auto-backup/settings', {
      method: 'PUT',
      token: adminToken,
      body: { enabled: true, frequency: 'DAILY', retention_days: 7, max_count: 10 },
    });
    expect(abPut.status).toBe(200);

    // Create full backup before adding temporary customer
    const bkRes = await apiCall('/backups', {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(bkRes.status).toBe(201);
    backupFilename = bkRes.data.filename;
    expect(backupFilename).toBeTruthy();

    const listRes = await apiCall('/backups', { token: adminToken });
    expect(listRes.status).toBe(200);
    expect(listRes.data.some((b: any) => b.filename === backupFilename)).toBe(true);

    const inspRes = await apiCall(`/backups/${encodeURIComponent(backupFilename)}/inspect`, { token: adminToken });
    expect(inspRes.status).toBe(200);

    // Add a customer AFTER the backup
    const custAfter = await apiCall(`/companies/${companyId}/customers`, {
      method: 'POST',
      token: adminToken,
      body: { name: 'After Backup Customer', billing_address: 'Delhi', state: 'Delhi', state_code: '07' },
    });
    expect(custAfter.status).toBe(201);

    // Restore from backup -> After Backup Customer should be gone!
    const restoreRes = await apiCall('/backups/restore', {
      method: 'POST',
      token: adminToken,
      body: { filename: backupFilename, mode: 'FULL_REPLACE' },
    });
    expect(restoreRes.status).toBe(200);

    const custList = await apiCall(`/companies/${companyId}/customers`, { token: adminToken });
    expect(custList.status).toBe(200);
    expect(custList.data.some((c: any) => c.name === 'After Backup Customer')).toBe(false);
  });

  it('performs Factory Reset & Wipe Data cleanly while preserving admin login', async () => {
    const resetRes = await apiCall('/reset-all-data', {
      method: 'POST',
      token: adminToken,
      headers: { 'X-EIM-Confirm-Reset': 'CONFIRM_RESET_ALL_DATA' },
      body: { confirm: 'RESET_ALL_DATA' },
    });
    expect(resetRes.status).toBe(200);
    expect(resetRes.data.success).toBe(true);

    const companiesAfter = await apiCall('/companies', { token: adminToken });
    expect(companiesAfter.status).toBe(200);
    expect(companiesAfter.data.length).toBe(0);
  });
});
