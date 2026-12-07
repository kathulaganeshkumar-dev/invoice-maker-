// tests/auth-rbac-sync.test.ts - Real Express + SQLite Integration Tests for Auth, RBAC, Concurrency & Sync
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
let dbPath = '';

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
  dbPath = path.join(os.tmpdir(), `eim_auth_test_${Date.now()}.sqlite3`);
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
  if (dbPath && fs.existsSync(dbPath)) {
    try {
      fs.unlinkSync(dbPath);
    } catch {
      // ignore
    }
  }
});

describe('Enterprise Auth, RBAC, Concurrency & Sync Suite', () => {
  let adminToken = '';
  let empAToken = '';
  let empBToken = '';
  let empAId = '';
  let empBId = '';
  let companyId = '';
  let customerId = '';

  it('rejects unauthenticated access to protected APIs', async () => {
    const bs = await apiCall('/auth/bootstrap-status');
    expect(bs.status).toBe(200);
    expect(bs.data.needsBootstrap).toBe(true);

    const unauth = await apiCall('/companies');
    expect(unauth.status).toBe(401);
  });

  it('bootstraps initial Host Administrator and blocks duplicate bootstrap', async () => {
    const res = await apiCall('/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        full_name: 'Host Admin',
        employee_code: 'EMP-001',
        username: 'hostadmin',
        password: 'AdminPassword@123',
      },
    });
    expect(res.status).toBe(201);
    expect(res.data.token).toBeTruthy();
    expect(res.data.session.isAdmin).toBe(true);
    adminToken = res.data.token;

    const second = await apiCall('/auth/bootstrap-admin', {
      method: 'POST',
      body: {
        full_name: 'Fake Admin',
        employee_code: 'EMP-999',
        username: 'fakeadmin',
        password: 'Password@123',
      },
    });
    expect(second.status).toBe(400);
  });

  it('enforces brute-force rate limiting and login validation', async () => {
    for (let i = 0; i < 5; i++) {
      const fail = await apiCall('/auth/login', {
        method: 'POST',
        body: { username: 'hostadmin', password: 'WrongPassword' },
      });
      expect(fail.status).toBe(401);
    }
    const locked = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'hostadmin', password: 'AdminPassword@123' },
    });
    expect(locked.status).toBe(429);
  });

  it('allows admin to create Employee A (Billing) and Employee B (Accounts) and blocks non-admin escalation', async () => {
    const resA = await apiCall('/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Employee A',
        employee_code: 'EMP-002',
        username: 'employee_a',
        password: 'EmpAPassword@123',
        role: 'BILLING',
      },
    });
    expect(resA.status).toBe(201);
    empAId = resA.data.employee.id;

    const resB = await apiCall('/employees', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Employee B',
        employee_code: 'EMP-003',
        username: 'employee_b',
        password: 'EmpBPassword@123',
        role: 'ACCOUNTS',
      },
    });
    expect(resB.status).toBe(201);
    empBId = resB.data.employee.id;

    const loginA = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'employee_a', password: 'EmpAPassword@123', device_id: 'pc-a', device_name: 'PC A' },
    });
    expect(loginA.status).toBe(200);
    empAToken = loginA.data.token;

    const loginB = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'employee_b', password: 'EmpBPassword@123', device_id: 'pc-b', device_name: 'PC B' },
    });
    expect(loginB.status).toBe(200);
    empBToken = loginB.data.token;

    // Employee A cannot access employee management or escalate privileges
    const forbiddenEmpList = await apiCall('/employees', { token: empAToken });
    expect(forbiddenEmpList.status).toBe(403);

    const forbiddenEscalate = await apiCall('/employees', {
      method: 'POST',
      token: empAToken,
      body: { full_name: 'Hacker', employee_code: 'EMP-666', username: 'hacker', password: 'Password123', is_admin: true },
    });
    expect(forbiddenEscalate.status).toBe(403);

    // Company and branch administration must be protected by the backend too.
    const forbiddenCompanyCreate = await apiCall('/companies', {
      method: 'POST',
      token: empAToken,
      body: { name: 'Unauthorized Company' },
    });
    expect(forbiddenCompanyCreate.status).toBe(403);

    const authorizedCompanyCreate = await apiCall('/companies', {
      method: 'POST',
      token: adminToken,
      body: { name: 'RBAC Test Company' },
    });
    expect(authorizedCompanyCreate.status).toBe(201);
    companyId = authorizedCompanyCreate.data.id;

    const forbiddenCompanyUpdate = await apiCall(`/companies/${companyId}`, {
      method: 'PUT',
      token: empAToken,
      body: { name: 'Unauthorized Rename' },
    });
    expect(forbiddenCompanyUpdate.status).toBe(403);

    const forbiddenBranchCreate = await apiCall(`/companies/${companyId}/branches`, {
      method: 'POST',
      token: empAToken,
      body: { name: 'Unauthorized Branch', code: 'UNAUTH' },
    });
    expect(forbiddenBranchCreate.status).toBe(403);
  });

  it('supports simultaneous invoice creation with unique numbering and idempotency protection', async () => {
    const compRes = await apiCall('/companies', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Central Test Corp',
        registered_address: '100 Main Road, Mumbai',
        state: 'Maharashtra',
        state_code: '27',
        gstin: '27AABCU9603R1ZM',
      },
    });
    expect(compRes.status).toBe(201);
    companyId = compRes.data.id;

    const custRes = await apiCall(`/companies/${companyId}/customers`, {
      method: 'POST',
      token: empAToken,
      body: {
        name: 'Concurrent Customer',
        billing_address: 'Mumbai',
        state: 'Maharashtra',
        state_code: '27',
      },
    });
    expect(custRes.status).toBe(201);
    customerId = custRes.data.id;

    // Employee A lacks delete permission on customers
    const delDenied = await apiCall(`/companies/${companyId}/customers/${customerId}`, {
      method: 'DELETE',
      token: empAToken,
    });
    expect(delDenied.status).toBe(403);

    // Employee A and Employee B create finalized invoices simultaneously
    const invPayload = {
      document_type: 'TAX_INVOICE',
      customer_id: customerId,
      customer_name: 'Concurrent Customer',
      invoice_date: '2026-12-07',
      due_date: '2026-12-14',
      finalize_on_create: true,
      items: [
        {
          item_name: 'Test Service',
          hsn_or_sac: '998313',
          unit: 'NOS',
          quantity: '1',
          rate: '1000.00',
          gst_rate: '18.00',
          is_tax_inclusive: false,
        },
      ],
    };

    const [invA, invB] = await Promise.all([
      apiCall(`/companies/${companyId}/invoices`, { method: 'POST', token: empAToken, body: invPayload }),
      apiCall(`/companies/${companyId}/invoices`, { method: 'POST', token: empBToken, body: invPayload }),
    ]);
    expect(invA.status).toBe(201);
    expect(invB.status).toBe(201);
    expect(invA.data.invoice_number).not.toBe(invB.data.invoice_number);

    // Idempotency duplicate protection
    const idemKey = 'test-idem-key-001';
    const first = await apiCall(`/companies/${companyId}/invoices`, {
      method: 'POST',
      token: empAToken,
      headers: { 'X-Idempotency-Key': idemKey },
      body: invPayload,
    });
    expect(first.status).toBe(201);
    const second = await apiCall(`/companies/${companyId}/invoices`, {
      method: 'POST',
      token: empAToken,
      headers: { 'X-Idempotency-Key': idemKey },
      body: invPayload,
    });
    expect(second.status).toBe(409);

    // Sync events & monitoring
    const syncRes = await apiCall(`/sync/events?companyId=${companyId}`, { token: empAToken });
    expect(syncRes.status).toBe(200);
    expect(syncRes.data.events.length).toBeGreaterThanOrEqual(3);

    const monRes = await apiCall('/monitoring/overview', { token: adminToken });
    expect(monRes.status).toBe(200);
    expect(monRes.data.summary.total_employees).toBe(3);
  });

  it('immediately revokes access when employee is deactivated and on logout', async () => {
    const deact = await apiCall(`/employees/${empBId}/status`, {
      method: 'POST',
      token: adminToken,
      body: { status: 'INACTIVE', reason: 'Test deactivation' },
    });
    expect(deact.status).toBe(200);

    // Employee B immediately loses access
    const empBMe = await apiCall('/auth/me', { token: empBToken });
    expect(empBMe.status).toBe(401);

    // Employee B cannot log in while inactive
    const empBLogin = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'employee_b', password: 'EmpBPassword@123' },
    });
    expect(empBLogin.status).toBe(403);

    // Employee A logs out -> token invalidated
    const logoutA = await apiCall('/auth/logout', { method: 'POST', token: empAToken });
    expect(logoutA.status).toBe(200);
    const empAMeAfter = await apiCall('/auth/me', { token: empAToken });
    expect(empAMeAfter.status).toBe(401);
  });

  it('enforces admin-only central server config, validation, and rollback', async () => {
    const pubRes = await apiCall('/server-config/public');
    expect(pubRes.status).toBe(200);
    expect(pubRes.data.config.server_name).toBe('OFFICE-SERVER');

    // Re-login Employee A and verify non-admin cannot read/modify full server config
    const loginA = await apiCall('/auth/login', {
      method: 'POST',
      body: { username: 'employee_a', password: 'EmpAPassword@123' },
    });
    expect(loginA.status).toBe(200);
    const deniedCfg = await apiCall('/server-config', { token: loginA.data.token });
    expect(deniedCfg.status).toBe(403);

    // Admin can update, validate, and rollback central server config
    const badCfg = await apiCall('/server-config', {
      method: 'PUT',
      token: adminToken,
      body: { connection_mode: 'PRIVATE_VPN', server_ip: '0.0.0.0', api_port: 443 },
    });
    expect(badCfg.status).toBe(400);

    const okCfg = await apiCall('/server-config', {
      method: 'PUT',
      token: adminToken,
      body: {
        server_name: 'HQ-OFFICE-SERVER',
        connection_mode: 'PRIVATE_VPN',
        server_hostname: 'hq.example.internal',
        api_protocol: 'https',
        api_port: 443,
        environment: 'production',
      },
    });
    expect(okCfg.status).toBe(200);
    expect(okCfg.data.config.server_name).toBe('HQ-OFFICE-SERVER');
    expect(okCfg.data.config.has_previous_config).toBe(true);

    const rolled = await apiCall('/server-config/rollback', { method: 'POST', token: adminToken });
    expect(rolled.status).toBe(200);
    expect(rolled.data.config.server_name).toBe('OFFICE-SERVER');
    expect(rolled.data.config.connection_mode).toBe('LOCAL_DEV');
  });
});
