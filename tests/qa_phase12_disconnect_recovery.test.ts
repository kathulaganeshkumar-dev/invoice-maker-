import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';

function reqJson(
  port: number,
  method: string,
  urlPath: string,
  body?: any,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const h: Record<string, string> = { Accept: 'application/json', ...headers };
    if (payload) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(payload).toString();
    }
    const req = http.request(`http://127.0.0.1:${port}/api${urlPath}`, { method, headers: h }, (res) => {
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

describe('Phase 12: Server Disconnection, Blocking & Idempotent Recovery', () => {
  let tmpDir = '';
  let dbPath = '';
  let server: http.Server | null = null;
  let port = 0;
  let adminToken = '';
  let companyId = '';
  let customerId = '';

  async function bootServer(targetPort = 0) {
    const db = await initDatabase({ type: 'sqlite', sqlitePath: dbPath });
    await seedInitialData(db);
    const app = express();
    app.use(express.json());
    app.use('/api', createApiRouter(db));
    await new Promise<void>((resolve) => {
      server = app.listen(targetPort, '127.0.0.1', () => {
        port = (server!.address() as any).port;
        resolve();
      });
    });
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-qa-disc-'));
    process.env.APP_DATA_DIR = tmpDir;
    dbPath = path.join(tmpDir, 'disc.sqlite3');
    await bootServer(0);

    const boot = await reqJson(port, 'POST', '/auth/bootstrap-admin', {
      full_name: 'Disc Admin',
      employee_code: 'DSC-1',
      username: 'discadmin',
      password: 'DiscPassword123!',
    });
    adminToken = boot.body.token;

    const comp = await reqJson(
      port,
      'POST',
      '/companies',
      { name: 'Disconnect Co', state_code: '27' },
      { Authorization: `Bearer ${adminToken}` }
    );
    companyId = comp.body.id;

    const cust = await reqJson(
      port,
      'POST',
      `/companies/${companyId}/customers`,
      { name: 'Recovery Customer', state_code: '27' },
      { Authorization: `Bearer ${adminToken}` }
    );
    customerId = cust.body.id;
  });

  afterAll(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks all mutations when server is down, then recovers cleanly with idempotency protection', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };

    // 1. Disconnect server
    await new Promise<void>((resolve) => server!.close(() => resolve()));
    server = null;
    await closeDatabase();

    // 2. Verify operations are blocked (ECONNREFUSED)
    await expect(
      reqJson(port, 'POST', `/companies/${companyId}/invoices`, { customer_id: customerId }, auth)
    ).rejects.toThrow(/ECONNREFUSED|connect/i);
    await expect(
      reqJson(port, 'POST', `/companies/${companyId}/inventory/adjust`, {}, auth)
    ).rejects.toThrow(/ECONNREFUSED|connect/i);
    await expect(
      reqJson(port, 'POST', `/companies/${companyId}/payments/customer`, {}, auth)
    ).rejects.toThrow(/ECONNREFUSED|connect/i);
    await expect(
      reqJson(port, 'PUT', `/companies/${companyId}/customers/${customerId}`, { name: 'Edited' }, auth)
    ).rejects.toThrow(/ECONNREFUSED|connect/i);

    // 3. Restart server on same port
    await bootServer(port);

    // 4. Verify normal access restored & no phantom invoice was created
    const listBefore = await reqJson(port, 'GET', `/companies/${companyId}/invoices`, undefined, auth);
    expect(listBefore.status).toBe(200);
    expect(listBefore.body.length).toBe(0);

    // 5. Idempotent retry creates exactly 1 invoice and blocks duplicate
    const idemKey = 'recovery-inv-001';
    const invPayload = {
      document_type: 'TAX_INVOICE',
      customer_id: customerId,
      invoice_date: '2026-12-07',
      items: [{ item_name: 'Recovery Service', quantity: 1, rate: 1000, gst_rate: 18 }],
    };
    const r1 = await reqJson(port, 'POST', `/companies/${companyId}/invoices`, invPayload, {
      ...auth,
      'X-Idempotency-Key': idemKey,
    });
    expect(r1.status).toBe(201);

    const r2 = await reqJson(port, 'POST', `/companies/${companyId}/invoices`, invPayload, {
      ...auth,
      'X-Idempotency-Key': idemKey,
    });
    expect(r2.status).toBe(409);
  });
});
