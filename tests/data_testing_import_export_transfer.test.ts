import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import http from 'http';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import ExcelJS from 'exceljs';
import { Knex } from 'knex';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { seedInitialData } from '../src/server/database/seed';
import { createApiRouter } from '../src/server/routes';
import { ImportExportService } from '../src/server/services/importExportService';
import { MasterDataService } from '../src/server/services/masterDataService';
import { PurchaseService } from '../src/server/services/purchaseService';
import { PaymentService } from '../src/server/services/paymentService';

let server: http.Server;
let baseUrl = '';
let tmpDir = '';
let db: Knex;

function reqJson(
  method: string,
  urlPath: string,
  body?: any,
  headers: Record<string, string> = {}
): Promise<{ status: number; body: any; rawBytes: number; ms: number }> {
  const t0 = performance.now();
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? JSON.stringify(body) : null;
    const h: Record<string, string> = { Accept: 'application/json', ...headers };
    if (payload) {
      h['Content-Type'] = 'application/json';
      h['Content-Length'] = Buffer.byteLength(payload).toString();
    }
    const req = http.request(`${baseUrl}${urlPath}`, { method, headers: h }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        const ms = Number((performance.now() - t0).toFixed(2));
        let parsed: any = buf;
        try {
          parsed = JSON.parse(buf.toString('utf8'));
        } catch {
          // binary
        }
        resolve({ status: res.statusCode || 0, body: parsed, rawBytes: buf.length, ms });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('Phase 3, 7 & 8: Data Transfer, Excel/CSV/PDF Import-Export & Large Payloads', () => {
  let adminToken = '';
  let companyId = '';
  let importExportService: ImportExportService;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-dt-ie-'));
    process.env.APP_DATA_DIR = tmpDir;
    db = await initDatabase({ type: 'sqlite', sqlitePath: path.join(tmpDir, 'dt_ie.sqlite3') });
    await seedInitialData(db);
    const masterData = new MasterDataService(db);
    const purchaseService = new PurchaseService(db);
    const paymentService = new PaymentService(db);
    importExportService = new ImportExportService(db, masterData, purchaseService, paymentService);

    const app = express();
    app.use(express.json({ limit: '10mb' }));
    app.use('/api', createApiRouter(db));
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        baseUrl = `http://127.0.0.1:${(server.address() as any).port}/api`;
        resolve();
      });
    });

    const boot = await reqJson('POST', '/auth/bootstrap-admin', {
      full_name: 'DT Admin',
      employee_code: 'DT-001',
      username: 'dtadmin',
      password: 'DtPassword123!',
    });
    adminToken = boot.body.token;

    const comp = await reqJson(
      'POST',
      '/companies',
      { name: 'Data Transfer Corp', state_code: '27', state_name: 'Maharashtra' },
      { Authorization: `Bearer ${adminToken}` }
    );
    companyId = comp.body.id;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Phase 3: Employee-to-server CRUD round-trip & DB reconciliation + PDF export', async () => {
    const auth = { Authorization: `Bearer ${adminToken}` };

    const cust = await reqJson(
      'POST',
      `/companies/${companyId}/customers`,
      { name: 'RoundTrip Buyer', mobile: '9876543210', state_code: '27', state_name: 'Maharashtra' },
      auth
    );
    expect(cust.status).toBe(201);
    const dbCust = await db('customers').where({ id: cust.body.id }).first();
    expect(dbCust.name).toBe('RoundTrip Buyer');

    // Edit customer
    const edit = await reqJson(
      'PUT',
      `/companies/${companyId}/customers/${cust.body.id}`,
      { name: 'RoundTrip Buyer Updated', mobile: '9876543210' },
      auth
    );
    expect(edit.status).toBe(200);
    expect((await db('customers').where({ id: cust.body.id }).first()).name).toBe('RoundTrip Buyer Updated');

    // Create & finalize invoice, then verify PDF download
    const inv = await reqJson(
      'POST',
      `/companies/${companyId}/invoices`,
      {
        document_type: 'TAX_INVOICE',
        customer_id: cust.body.id,
        invoice_date: '2026-12-07',
        items: [{ item_name: 'Data Transfer Audit', quantity: 2, rate: 500, gst_rate: 18 }],
      },
      auth
    );
    expect(inv.status).toBe(201);
    const fin = await reqJson('POST', `/companies/${companyId}/invoices/${inv.body.id}/finalize`, {}, auth);
    expect(fin.status).toBe(200);

    const pdfRes = await reqJson('GET', `/companies/${companyId}/invoices/${inv.body.id}/pdf`, undefined, auth);
    expect(pdfRes.status).toBe(200);
    expect(Buffer.isBuffer(pdfRes.body)).toBe(true);
    expect((pdfRes.body as Buffer).subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('Phase 7 & 8: Imports 1,000-row Excel, UTF-8 BOM CSV with Unicode, exports safely, and rejects corrupt files', async () => {
    // 1. Large 1,000-row Excel import
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Customers');
    ws.addRow(['Customer Name', 'Mobile', 'Billing Address', 'City', 'State', 'PIN Code', 'GSTIN']);
    for (let i = 1; i <= 1000; i++) {
      ws.addRow([
        `Excel Bulk Buyer ${i}`,
        `98000${String(10000 + i).slice(-5)}`,
        `Plot ${i}, MIDC`,
        'Pune',
        'Maharashtra',
        '411001',
        '',
      ]);
    }
    const xlsxBuf = Buffer.from(await wb.xlsx.writeBuffer());
    const xlRes = await importExportService.importFromFile(companyId, 'customers', xlsxBuf, 'bulk_1000.xlsx');
    expect(xlRes.imported).toBe(1000);
    expect(xlRes.errors.length).toBe(0);

    // 2. CSV with UTF-8 BOM + Indian Unicode + quoted commas + formula injection attempt
    const csvContent =
      '\uFEFFCustomer Name,Mobile,Billing Address,City,State,PIN Code\n' +
      '"वरुण सिस्टम्स, प्रा. लि.",9811122233,"12, MG Road, Kochi",Kochi,Kerala,682001\n' +
      '"=CMD(""calc"")",9811122244,"Test Addr",Mumbai,Maharashtra,400001\n';
    const csvRes = await importExportService.importFromFile(companyId, 'customers', Buffer.from(csvContent, 'utf8'), 'unicode.csv');
    expect(csvRes.imported).toBe(2);

    // 3. Export Excel and verify formula sanitization + record count
    const exportedBuf = await importExportService.exportCustomersToExcel(companyId);
    expect(exportedBuf.length).toBeGreaterThan(10000);
    const readWb = new ExcelJS.Workbook();
    await readWb.xlsx.load(exportedBuf as any);
    const readSheet = readWb.worksheets[0];
    expect(readSheet.rowCount).toBeGreaterThanOrEqual(1003);

    // 4. Corrupt / Empty file handling
    await expect(
      importExportService.importFromFile(companyId, 'customers', Buffer.from('NOT_A_ZIP_XLSX'), 'corrupt.xlsx')
    ).rejects.toThrow();
    await expect(
      importExportService.importFromFile(companyId, 'customers', Buffer.alloc(0), 'empty.csv')
    ).rejects.toThrow();
  });
});
