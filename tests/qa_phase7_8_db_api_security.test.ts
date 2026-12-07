import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import { Knex } from 'knex';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';
let dbPath = '';
let db: Knex;

function rawHttp(
  method: string,
  urlPath: string,
  rawBody?: string,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any; text: string }> {
  return new Promise((resolve, reject) => {
    const h: Record<string, string> = { Accept: 'application/json', ...headers };
    if (rawBody !== undefined) {
      h['Content-Type'] = h['Content-Type'] || 'application/json';
      h['Content-Length'] = Buffer.byteLength(rawBody).toString();
    }
    const req = http.request(`${baseUrl}${urlPath}`, { method, headers: h }, (res) => {
      let text = '';
      res.on('data', (c) => (text += c.toString()));
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode || 0, body: JSON.parse(text), text });
        } catch {
          resolve({ status: res.statusCode || 0, body: null, text });
        }
      });
    });
    req.on('error', reject);
    if (rawBody !== undefined) req.write(rawBody);
    req.end();
  });
}

describe('Phase 7 & 8: Database Integrity, API Edge-Cases & Security Audit', () => {
  let adminToken = '';
  let compA = '';
  let compB = '';
  let custA = '';
  let invA = '';

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-qa-sec-'));
    process.env.APP_DATA_DIR = tmpDir;
    dbPath = path.join(tmpDir, 'sec_test.sqlite3');
    db = await initDatabase({ type: 'sqlite', sqlitePath: dbPath });
    await seedInitialData(db);

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use((err: any, _req: any, res: any, next: any) => {
      if (err?.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Malformed JSON payload.' });
      }
      return next(err);
    });
    app.use('/api', createApiRouter(db));

    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address() as any;
        baseUrl = `http://127.0.0.1:${addr.port}/api`;
        resolve();
      });
    });

    const boot = await rawHttp(
      'POST',
      '/auth/bootstrap-admin',
      JSON.stringify({
        full_name: 'Sec Admin',
        employee_code: 'SEC-001',
        username: 'secadmin',
        password: 'SecPassword123!',
      })
    );
    adminToken = boot.body.token;

    const rA = await rawHttp(
      'POST',
      '/companies',
      JSON.stringify({ name: 'Company Alpha', state_code: '27', state_name: 'Maharashtra' }),
      { Authorization: `Bearer ${adminToken}` }
    );
    compA = rA.body.id;

    const rB = await rawHttp(
      'POST',
      '/companies',
      JSON.stringify({ name: 'Company Beta', state_code: '07', state_name: 'Delhi' }),
      { Authorization: `Bearer ${adminToken}` }
    );
    compB = rB.body.id;

    const cA = await rawHttp(
      'POST',
      `/companies/${compA}/customers`,
      JSON.stringify({ name: 'Alpha Secret Customer', state_code: '27' }),
      { Authorization: `Bearer ${adminToken}` }
    );
    custA = cA.body.id;

    const iA = await rawHttp(
      'POST',
      `/companies/${compA}/invoices`,
      JSON.stringify({
        document_type: 'TAX_INVOICE',
        customer_id: custA,
        invoice_date: '2026-12-07',
        items: [{ item_name: 'Consulting', quantity: 1, rate: 500, gst_rate: 18 }],
      }),
      { Authorization: `Bearer ${adminToken}` }
    );
    invA = iA.body.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Phase 7: Verifies SQLite WAL, foreign_keys, busy_timeout, integrity_check, and rollback', async () => {
    const jm = await db.raw('PRAGMA journal_mode;');
    const fk = await db.raw('PRAGMA foreign_keys;');
    const bt = await db.raw('PRAGMA busy_timeout;');
    const ic = await db.raw('PRAGMA integrity_check;');

    expect(String(jm[0]?.journal_mode || '').toLowerCase()).toBe('wal');
    expect(Number(fk[0]?.foreign_keys)).toBe(1);
    expect(Number(bt[0]?.timeout ?? bt[0]?.busy_timeout)).toBe(5000);
    expect(String(ic[0]?.integrity_check || '').toLowerCase()).toBe('ok');

    // Transaction rollback leaves no partial rows
    await expect(
      db.transaction(async (trx) => {
        await trx('categories').insert({
          id: 'rollback-cat-id',
          company_id: compA,
          name: 'Should Rollback',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
        throw new Error('Simulated crash mid-transaction');
      })
    ).rejects.toThrow('Simulated crash mid-transaction');

    const ghost = await db('categories').where({ id: 'rollback-cat-id' }).first();
    expect(ghost).toBeUndefined();
  });

  it('Phase 8: Rejects malformed JSON, invalid IDs, SQLi payloads, and prevents cross-company access', async () => {
    // Malformed JSON
    const badJson = await rawHttp('POST', `/companies/${compA}/customers`, '{bad-json', {
      Authorization: `Bearer ${adminToken}`,
    });
    expect(badJson.status).toBe(400);
    expect(badJson.text).not.toContain('SyntaxError:');

    // Invalid ID -> 404
    const notFound = await rawHttp('GET', `/companies/${compA}/invoices/nonexistent-id-999`, undefined, {
      Authorization: `Bearer ${adminToken}`,
    });
    expect(notFound.status).toBe(404);

    // SQL injection in search query returns safely without leaking Company A customers into Company B
    const sqli = await rawHttp(
      'GET',
      `/companies/${compB}/customers?search=${encodeURIComponent("' OR 1=1 --")}`,
      undefined,
      { Authorization: `Bearer ${adminToken}` }
    );
    expect(sqli.status).toBe(200);
    expect(Array.isArray(sqli.body)).toBe(true);
    expect(sqli.body.some((c: any) => c.id === custA)).toBe(false);

    // Cross-company isolation: Company B URL cannot read/modify Company A's invoice
    const crossRead = await rawHttp('GET', `/companies/${compB}/invoices/${invA}`, undefined, {
      Authorization: `Bearer ${adminToken}`,
    });
    expect(crossRead.status).toBe(404);

    const crossDel = await rawHttp('DELETE', `/companies/${compB}/invoices/${invA}`, undefined, {
      Authorization: `Bearer ${adminToken}`,
    });
    expect([400, 404]).toContain(crossDel.status);
  });

  it('Phase 8: Scrubs secrets in /settings & /employees and enforces X-Idempotency-Key', async () => {
    const settingsRes = await rawHttp('GET', '/settings', undefined, { Authorization: `Bearer ${adminToken}` });
    expect(settingsRes.status).toBe(200);
    expect(settingsRes.body.admin_pin_hash).toBeUndefined();
    expect(settingsRes.body.pg_password).toBe('');

    const empRes = await rawHttp('GET', '/employees', undefined, { Authorization: `Bearer ${adminToken}` });
    expect(empRes.status).toBe(200);
    for (const e of empRes.body.employees) {
      expect(e.password_hash).toBeUndefined();
    }

    // Idempotency key prevents duplicate customer creation
    const idemKey = 'idem-cust-001';
    const first = await rawHttp(
      'POST',
      `/companies/${compA}/customers`,
      JSON.stringify({ name: 'Idempotent Customer' }),
      { Authorization: `Bearer ${adminToken}`, 'X-Idempotency-Key': idemKey }
    );
    expect(first.status).toBe(201);

    const dup = await rawHttp(
      'POST',
      `/companies/${compA}/customers`,
      JSON.stringify({ name: 'Idempotent Customer' }),
      { Authorization: `Bearer ${adminToken}`, 'X-Idempotency-Key': idemKey }
    );
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('DUPLICATE_OPERATION');
  });
});
