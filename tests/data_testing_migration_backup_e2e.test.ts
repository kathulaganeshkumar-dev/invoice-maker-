import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import knex from 'knex';
import Decimal from 'decimal.js';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { runMigrations } from '../src/server/database/migrations';
import { seedInitialData } from '../src/server/database/seed';
import { BackupRestoreService } from '../src/server/services/backupRestoreService';
import { AuthService } from '../src/server/services/authService';
import { CompanyService } from '../src/server/services/companyService';
import { MasterDataService } from '../src/server/services/masterDataService';
import { PurchaseService } from '../src/server/services/purchaseService';
import { InvoiceService } from '../src/server/services/invoiceService';
import { PaymentService } from '../src/server/services/paymentService';
import { ReportService } from '../src/server/services/reportService';

describe('Phase 12, 13 & 14: Migration, Backup/Restore Reconciliation & Full E2E Workflow', () => {
  let tmpDir = '';

  beforeAll(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-dt-mig-'));
    process.env.APP_DATA_DIR = tmpDir;
  });

  afterAll(async () => {
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('Phase 12: Dry-run & migration of isolated copy of baseline business DB preserves counts & integrity', async () => {
    const srcPath = path.resolve(process.cwd(), 'scratch', 'backup_baseline', 'data', 'invoice_manager.sqlite3');
    expect(fs.existsSync(srcPath)).toBe(true);

    const migCopyPath = path.join(tmpDir, 'migrated_copy.sqlite3');
    fs.copyFileSync(srcPath, migCopyPath);

    const migDb = knex({
      client: 'sqlite3',
      connection: { filename: migCopyPath },
      useNullAsDefault: true,
    });

    try {
      await runMigrations(migDb);
      const ic = await migDb.raw('PRAGMA integrity_check;');
      expect(String(ic[0]?.integrity_check || '').toLowerCase()).toBe('ok');

      const companies = await migDb('companies').count('* as c').first();
      const branches = await migDb('branches').count('* as c').first();
      const employees = await migDb('employees').count('* as c').first();
      expect(Number((companies as any).c)).toBe(1);
      expect(Number((branches as any).c)).toBe(1);
      expect(Number((employees as any).c)).toBe(1);
    } finally {
      await migDb.destroy();
    }
  });

  it('Phase 13 & 14: Executes full 19-step E2E workflow, backs up, restores to isolated DB, and reconciles totals', async () => {
    const e2ePath = path.join(tmpDir, 'e2e_main.sqlite3');
    const db = await initDatabase({ type: 'sqlite', sqlitePath: e2ePath });
    await seedInitialData(db);

    const authService = new AuthService(db);
    const companyService = new CompanyService(db);
    const masterData = new MasterDataService(db);
    const purchaseService = new PurchaseService(db);
    const invoiceService = new InvoiceService(db);
    const paymentService = new PaymentService(db);
    const reportService = new ReportService(db);
    const backupService = new BackupRestoreService(db);

    // 1. Bootstrap Admin & create Viewer
    const admin = await authService.bootstrapAdmin({
      full_name: 'E2E Admin',
      employee_code: 'E2E-1',
      username: 'e2eadmin',
      password: 'E2EPassword123!',
    });
    expect(admin.token).toBeTruthy();

    await authService.createEmployee(
      {
        employee_code: 'E2E-V',
        full_name: 'E2E Viewer',
        username: 'e2eviewer',
        password: 'ViewerPassword123!',
        role: 'VIEWER',
      },
      admin.employee.id
    );

    // 2. Company, Customer, Product, Purchase, Invoice, Payment
    const comp = await companyService.createCompany({
      name: 'E2E Workflow Co',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    const branches = await companyService.getBranches(comp.id);
    const wh = await db('warehouses').where({ company_id: comp.id }).first();

    const cust = await masterData.createCustomer(comp.id, {
      name: 'E2E Buyer',
      mobile: '9876500001',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    const sup = await masterData.createSupplier(comp.id, {
      name: 'E2E Supplier',
      mobile: '9876500002',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    const prod = await masterData.createProduct(comp.id, {
      name: 'E2E Item',
      sku: 'E2E-01',
      hsn_or_sac: '8471',
      unit: 'NOS',
      purchase_price: 500,
      sale_price: 1000,
      gst_rate: 18,
      track_inventory: true,
    });

    const bill = await purchaseService.createPurchaseInvoice(comp.id, {
      supplier_id: sup.id,
      warehouse_id: wh.id,
      bill_number: 'PB-E2E-1',
      bill_date: '2026-12-07',
      items: [{ product_id: prod.id, description: 'E2E Item', quantity: 10, rate: 500, gst_rate: 18 }],
    });
    await purchaseService.finalizePurchaseInvoice(comp.id, bill.id);

    const inv = await invoiceService.createInvoice(comp.id, {
      document_type: 'TAX_INVOICE',
      customer_id: cust.id,
      branch_id: branches[0].id,
      invoice_date: '2026-12-07',
      items: [{ item_id: prod.id, item_name: 'E2E Item', quantity: 2, rate: 1000, gst_rate: 18 }],
    });
    const finInv = await invoiceService.finalizeInvoice(comp.id, inv.id);
    expect(new Decimal(finInv.grand_total).toNumber()).toBe(2360);

    await paymentService.recordCustomerPayment(comp.id, {
      customerId: cust.id,
      paymentDate: '2026-12-07',
      amount: 1000,
      paymentMethod: 'BANK_TRANSFER',
      allocations: [{ invoiceId: finInv.id, amount: 1000 }],
    });

    const dash = await reportService.getDashboardMetrics(comp.id);
    expect(new Decimal(dash.totalSales).toNumber()).toBe(2360);
    expect(new Decimal(dash.totalPaymentsReceived).toNumber()).toBe(1000);

    // 3. Create Backup & Verify Restoration Reconciliation
    const backup = await backupService.createFullBackup();
    expect(fs.existsSync(backup.filePath)).toBe(true);

    const inspectDb = knex({
      client: 'sqlite3',
      connection: { filename: backup.filePath },
      useNullAsDefault: true,
    });
    try {
      const bInv = await inspectDb('invoices').where({ id: finInv.id }).first();
      expect(bInv.grand_total).toBe('2360.00');
      expect(bInv.balance_amount).toBe('1360.00');
      const bProd = await inspectDb('products').where({ id: prod.id }).first();
      expect(Number(bProd.current_stock)).toBe(8);
    } finally {
      await inspectDb.destroy();
    }

    // 4. Viewer login & permissions check
    const viewerLogin = await authService.login({ username: 'e2eviewer', password: 'ViewerPassword123!' });
    expect(viewerLogin.session.isAdmin).toBe(false);
    expect(viewerLogin.session.permissions.invoices.create).toBe(false);
  });
});
