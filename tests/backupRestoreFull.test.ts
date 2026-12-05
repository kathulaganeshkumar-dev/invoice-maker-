import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import knex, { Knex } from 'knex';
import { runMigrations } from '../src/server/database/migrations';
import { seedInitialData } from '../src/server/database/seed';
import { CompanyService } from '../src/server/services/companyService';
import { MasterDataService } from '../src/server/services/masterDataService';
import { InvoiceService } from '../src/server/services/invoiceService';
import { QuotationService } from '../src/server/services/quotationService';
import { PurchaseService } from '../src/server/services/purchaseService';
import { PaymentService } from '../src/server/services/paymentService';
import { BACKUP_TABLE_ORDER, BackupRestoreService } from '../src/server/services/backupRestoreService';
import { PdfEngine } from '../src/server/services/pdfEngine';
import { PDFDocument } from 'pdf-lib';

describe('Full Multi-Company Backup & Restore (Repeated Wipe-and-Restore Cycles)', () => {
  let tmpDir: string;
  let dbPath: string;
  let db: Knex;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-backup-test-'));
    dbPath = path.join(tmpDir, 'live_test.sqlite3');

    db = knex({
      client: 'sqlite3',
      connection: { filename: dbPath },
      useNullAsDefault: true,
    });
    await db.raw('PRAGMA journal_mode = WAL');
    await db.raw('PRAGMA foreign_keys = ON');
    await runMigrations(db);
    await seedInitialData(db);

    const companyService = new CompanyService(db);
    const masterService = new MasterDataService(db);
    const invoiceService = new InvoiceService(db);
    const quotationService = new QuotationService(db, invoiceService);
    const purchaseService = new PurchaseService(db);
    const paymentService = new PaymentService(db);

    // Company 1 (Telangana)
    const c1 = await companyService.createCompany({
      name: 'Apex Tech Solutions Pvt. Ltd.',
      state: 'Telangana',
      state_code: '36',
      gstin: '36AABCA1234F1Z5',
    });
    // Company 2 (Maharashtra)
    const c2 = await companyService.createCompany({
      name: 'Bharat Industrial Supplies',
      state: 'Maharashtra',
      state_code: '27',
      gstin: '27AABCB5678G1Z2',
    });

    await companyService.createTermsPoint(c1.id, 'Custom Invoice Term A', 'INVOICE');
    await companyService.createTermsPoint(c1.id, 'Custom Quote Term B', 'QUOTATION');

    const cust1 = await masterService.createCustomer(c1.id, {
      name: 'Telangana Intra Customer',
      customer_type: 'CORPORATE',
      mobile: '9876543210',
      state: 'Telangana',
      state_code: '36',
      gstin: '36AAACT3333F1Z9',
    });
    const cust2 = await masterService.createCustomer(c2.id, {
      name: 'Maharashtra Intra Customer',
      customer_type: 'CORPORATE',
      mobile: '9876500000',
      state: 'Maharashtra',
      state_code: '27',
      gstin: '27AAACR1111D1Z5',
    });

    const sup1 = await masterService.createSupplier(c1.id, {
      name: 'Ingram Micro India',
      mobile: '9123456780',
      state: 'Maharashtra',
      state_code: '27',
      gstin: '27AAACI1234A1Z5',
    });

    const prod1 = await masterService.createProduct(c1.id, {
      item_type: 'PRODUCT',
      name: 'Dell Latitude 5440',
      description: 'Core i7, 16GB RAM, 512GB SSD',
      hsn_or_sac: '8471',
      gst_rate: '18.00',
      selling_price: '68500.00',
      purchase_price: '54000.00',
      current_stock: '15',
    });

    const inv1 = await invoiceService.createInvoice(c1.id, {
      customer_id: cust1.id,
      items: [
        {
          item_id: prod1.id,
          item_type: 'PRODUCT',
          item_name: prod1.name,
          description: prod1.description,
          hsn_or_sac: prod1.hsn_or_sac,
          quantity: 2,
          rate: 68500,
          gst_rate: 18,
        },
      ],
    });
    await invoiceService.finalizeInvoice(c1.id, inv1.id);

    await quotationService.createQuotation(c1.id, {
      customer_id: cust1.id,
      items: [
        {
          item_id: prod1.id,
          item_type: 'PRODUCT',
          item_name: prod1.name,
          description: prod1.description,
          hsn_or_sac: prod1.hsn_or_sac,
          quantity: 3,
          rate: 68500,
          gst_rate: 18,
        },
      ],
    });

    const wh1 = await db('warehouses').where({ company_id: c1.id }).first();
    const bill1 = await purchaseService.createPurchaseInvoice(c1.id, {
      warehouse_id: wh1.id,
      supplier_id: sup1.id,
      supplier_name: sup1.name,
      supplier_gstin: sup1.gstin,
      vendor_bill_number: 'ING-001',
      items: [
        {
          product_id: prod1.id,
          item_name: prod1.name,
          hsn_or_sac: prod1.hsn_or_sac,
          quantity: 4,
          rate: 54000,
          gst_rate: 18,
        },
      ],
    });
    await purchaseService.finalizePurchaseInvoice(c1.id, bill1.id);

    await paymentService.recordCustomerPayment(c1.id, {
      customerId: cust1.id,
      amount: inv1.grand_total,
      paymentMethod: 'BANK_TRANSFER',
      allocations: [{ invoiceId: inv1.id, amount: inv1.grand_total }],
    });

    // Ensure Company 2 also has its own customer
    expect(cust2.company_id).toBe(c2.id);
  });

  afterAll(async () => {
    await db.destroy();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('restores ALL companies and every table across 5 wipe-and-restore cycles, then generates PDFs on demand', async () => {
    const backupSvc = new BackupRestoreService(db, tmpDir);

    // Exercise a sizable persisted setting as part of the exact round trip.
    await db('app_settings').update({ software_icon: `data:image/png;base64,${'A'.repeat(2 * 1024 * 1024)}` });

    const snapshotState = async () => {
      const snapshot: Record<string, any[]> = {};
      for (const table of BACKUP_TABLE_ORDER) {
        if (!(await db.schema.hasTable(table))) continue;
        const rows = await db(table).select('*');
        snapshot[table] = rows.sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      }
      return snapshot;
    };

    const initialState = await snapshotState();
    expect(initialState.companies.length).toBe(2);
    expect(initialState.invoices.length).toBe(1);
    expect(Number(initialState.invoices[0].total_cgst)).toBeGreaterThan(0);
    expect(initialState.app_settings[0].software_icon.length).toBeGreaterThan(2 * 1024 * 1024);

    // 1. Create full backup
    const fullBackup = await backupSvc.createFullBackup();
    expect(fs.existsSync(fullBackup.filePath)).toBe(true);
    const externalCopy = path.join(tmpDir, 'external_usb_backup.sqlite3');
    fs.copyFileSync(fullBackup.filePath, externalCopy);

    // Run five repeated wipe -> restore -> verify cycles against every backed-up table.
    for (let cycle = 1; cycle <= 5; cycle++) {
      // Completely wipe all business data
      await db.raw('PRAGMA foreign_keys = OFF');
      for (const tbl of [...BACKUP_TABLE_ORDER].reverse()) {
        await db(tbl).del();
      }
      await db.raw('PRAGMA foreign_keys = ON');

      expect((await db('companies').select('id')).length).toBe(0);

      // Restore from uploaded path (cycles 1 & 3) or saved filename (cycle 2)
      const summary = cycle % 2 === 1
        ? await backupSvc.restoreFromUploadedPath(externalCopy, 'external_usb_backup.sqlite3', { mode: 'FULL_REPLACE' })
        : await backupSvc.restoreFromBackup(fullBackup.filename, { mode: 'FULL_REPLACE' });

      expect(summary.mode).toBe('FULL_REPLACE');
      expect(summary.companies).toBe(2);

      const restoredState = await snapshotState();
      expect(restoredState).toEqual(initialState);

      // Verify PDF can be generated on-demand from restored invoice
      const invId = restoredState.invoices[0].id;
      const compId = restoredState.invoices[0].company_id;
      const invSvc = new InvoiceService(db);
      const compSvc = new CompanyService(db);
      const fullInv = await invSvc.getInvoiceById(compId, invId);
      const fullComp = await compSvc.getCompanyById(compId);
      const pdfBytes = await PdfEngine.generateInvoicePdf(fullInv!, {
        mode: 'PREPRINTED_STATIONERY',
        company: fullComp!,
      });
      const pdfDoc = await PDFDocument.load(pdfBytes);
      expect(pdfDoc.getPageCount()).toBe(1);
    }
  });

  it('rejects a corrupt backup without changing the current database', async () => {
    const backupSvc = new BackupRestoreService(db, tmpDir);
    const before: Record<string, any[]> = {};
    for (const table of BACKUP_TABLE_ORDER) {
      const rows = await db(table).select('*');
      before[table] = rows.sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    }

    const corruptPath = path.join(tmpDir, 'corrupt.sqlite3');
    fs.writeFileSync(corruptPath, Buffer.concat([Buffer.from('SQLite format 3\0', 'ascii'), Buffer.alloc(512)]));
    await expect(
      backupSvc.restoreFromUploadedPath(corruptPath, 'corrupt.sqlite3', { mode: 'FULL_REPLACE' })
    ).rejects.toThrow();

    for (const table of BACKUP_TABLE_ORDER) {
      const rows = await db(table).select('*');
      expect(rows.sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b)))).toEqual(before[table]);
    }
  });
});
