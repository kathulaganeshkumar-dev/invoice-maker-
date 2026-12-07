import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import Decimal from 'decimal.js';
import { Knex } from 'knex';
import { initDatabase, closeDatabase } from '../src/server/database/connection';
import { seedInitialData } from '../src/server/database/seed';
import { CompanyService } from '../src/server/services/companyService';
import { MasterDataService } from '../src/server/services/masterDataService';
import { InventoryService } from '../src/server/services/inventoryService';
import { PurchaseService } from '../src/server/services/purchaseService';
import { InvoiceService } from '../src/server/services/invoiceService';
import { QuotationService } from '../src/server/services/quotationService';
import { PaymentService } from '../src/server/services/paymentService';
import { ReportService } from '../src/server/services/reportService';

describe('Phase 5 & 6: Financial Precision, GST Reports, Inventory Atomicity & Concurrency', () => {
  let db: Knex;
  let tmpDir = '';
  let companyId = '';
  let branchId = '';
  let whMainId = '';
  let whSecId = '';
  let customerIntraId = '';
  let customerInterId = '';
  let supplierId = '';
  let productId = '';

  let companyService: CompanyService;
  let masterData: MasterDataService;
  let inventoryService: InventoryService;
  let purchaseService: PurchaseService;
  let invoiceService: InvoiceService;
  let quotationService: QuotationService;
  let paymentService: PaymentService;
  let reportService: ReportService;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'eim-qa-fin-'));
    process.env.APP_DATA_DIR = tmpDir;
    db = await initDatabase({ type: 'sqlite', sqlitePath: path.join(tmpDir, 'fin_test.sqlite3') });
    await seedInitialData(db);

    companyService = new CompanyService(db);
    masterData = new MasterDataService(db);
    inventoryService = new InventoryService(db);
    purchaseService = new PurchaseService(db);
    invoiceService = new InvoiceService(db);
    quotationService = new QuotationService(db, invoiceService);
    paymentService = new PaymentService(db);
    reportService = new ReportService(db);

    const company = await companyService.createCompany({
      name: 'Precision Finance Co',
      legal_name: 'Precision Finance Co Pvt Ltd',
      gstin: '27AABCP1234F1Z5',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    companyId = company.id;
    await db('company_settings').where({ company_id: companyId }).update({ allow_negative_stock: false });

    const branches = await companyService.getBranches(companyId);
    branchId = branches[0].id;

    const warehouses = await inventoryService.getWarehouses(companyId);
    whMainId = warehouses[0].id;
    const wh2 = await inventoryService.createWarehouse(companyId, { name: 'Secondary Depot', code: 'WH-02' });
    whSecId = wh2.id;

    const custIntra = await masterData.createCustomer(companyId, {
      name: 'Mumbai Buyer Ltd',
      gstin: '27AADCM1234M1Z2',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    customerIntraId = custIntra.id;

    const custInter = await masterData.createCustomer(companyId, {
      name: 'Delhi Buyer Ltd',
      gstin: '07AABCD1234D1Z9',
      state_code: '07',
      state_name: 'Delhi',
    });
    customerInterId = custInter.id;

    const sup = await masterData.createSupplier(companyId, {
      name: 'Pune Raw Materials',
      gstin: '27AABCS5678S1Z1',
      state_code: '27',
      state_name: 'Maharashtra',
    });
    supplierId = sup.id;

    const prod = await masterData.createProduct(companyId, {
      name: 'Industrial Servo Drive',
      sku: 'SRV-100',
      hsn_or_sac: '85044090',
      unit: 'NOS',
      sale_price: 1000,
      purchase_price: 600,
      gst_rate: 18,
      track_inventory: true,
    });
    productId = prod.id;
  });

  afterAll(async () => {
    await closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Purchase inward & warehouse stock transfer conserve total inventory', async () => {
    const bill = await purchaseService.createPurchaseInvoice(companyId, {
      supplier_id: supplierId,
      warehouse_id: whMainId,
      bill_number: 'PB-001',
      bill_date: '2026-12-01',
      items: [
        {
          product_id: productId,
          description: 'Industrial Servo Drive',
          hsn_or_sac: '85044090',
          quantity: 20,
          unit: 'NOS',
          rate: 600,
          gst_rate: 18,
        },
      ],
    });
    await purchaseService.finalizePurchaseInvoice(companyId, bill.id);

    const bal1 = await inventoryService.getStockBalances(companyId, whMainId);
    expect(Number(bal1.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(20);

    // Transfer 5 units to Secondary Depot
    await inventoryService.transferStock(companyId, {
      product_id: productId,
      from_warehouse_id: whMainId,
      to_warehouse_id: whSecId,
      quantity: 5,
      notes: 'Rebalance stock',
    });

    const mainBal = await inventoryService.getStockBalances(companyId, whMainId);
    const secBal = await inventoryService.getStockBalances(companyId, whSecId);
    expect(Number(mainBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(15);
    expect(Number(secBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(5);
  });

  it('2. Prevents negative stock on invoice finalization and rolls back cleanly', async () => {
    const draftInv = await invoiceService.createInvoice(companyId, {
      document_type: 'TAX_INVOICE',
      customer_id: customerIntraId,
      branch_id: branchId,
      warehouse_id: whMainId,
      invoice_date: '2026-12-02',
      items: [
        {
          item_id: productId,
          item_name: 'Industrial Servo Drive',
          hsn_or_sac: '85044090',
          quantity: 999, // Exceeds 15 available in whMainId
          unit: 'NOS',
          rate: 1000,
          gst_rate: 18,
        },
      ],
    });

    await expect(invoiceService.finalizeInvoice(companyId, draftInv.id)).rejects.toThrow(/Insufficient stock/i);
    const after = await invoiceService.getInvoiceById(companyId, draftInv.id);
    expect(after?.status).toBe('DRAFT');

    const mainBal = await inventoryService.getStockBalances(companyId, whMainId);
    expect(Number(mainBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(15);
  });

  it('3. Computes exact Intra-State & Inter-State GST, GSTR-1 HSN taxes (RISK-01 regression), and payments', async () => {
    // Intra-state: 2 qty * 1000 = 2000, 10% discount = 200, taxable = 1800, 18% GST = 324 (162 CGST + 162 SGST), total = 2124
    const invIntra = await invoiceService.createInvoice(companyId, {
      document_type: 'TAX_INVOICE',
      customer_id: customerIntraId,
      branch_id: branchId,
      warehouse_id: whMainId,
      invoice_date: '2026-12-03',
      items: [
        {
          item_id: productId,
          item_name: 'Industrial Servo Drive',
          hsn_or_sac: '85044090',
          quantity: 2,
          unit: 'NOS',
          rate: 1000,
          discount_percentage: 10,
          gst_rate: 18,
        },
      ],
    });
    const finIntra = await invoiceService.finalizeInvoice(companyId, invIntra.id);
    expect(new Decimal(finIntra.total_taxable_value).toNumber()).toBe(1800);
    expect(new Decimal(finIntra.total_cgst).toNumber()).toBe(162);
    expect(new Decimal(finIntra.total_sgst).toNumber()).toBe(162);
    expect(new Decimal(finIntra.total_igst).toNumber()).toBe(0);
    expect(new Decimal(finIntra.grand_total).toNumber()).toBe(2124);

    // Partial update on finalized invoice preserves line items & totals
    const patched = await invoiceService.updateInvoice(companyId, finIntra.id, { notes: 'Verified Note' });
    expect(patched.items?.length).toBe(1);
    expect(new Decimal(patched.grand_total).toNumber()).toBe(2124);

    // Inter-state: 3 qty * 1000 = 3000, 18% IGST = 540, total = 3540
    const invInter = await invoiceService.createInvoice(companyId, {
      document_type: 'TAX_INVOICE',
      customer_id: customerInterId,
      branch_id: branchId,
      warehouse_id: whMainId,
      invoice_date: '2026-12-04',
      place_of_supply_code: '07',
      place_of_supply_state: 'Delhi',
      items: [
        {
          item_id: productId,
          item_name: 'Industrial Servo Drive',
          hsn_or_sac: '85044090',
          quantity: 3,
          unit: 'NOS',
          rate: 1000,
          gst_rate: 18,
        },
      ],
    });
    const finInter = await invoiceService.finalizeInvoice(companyId, invInter.id);
    expect(new Decimal(finInter.total_igst).toNumber()).toBe(540);
    expect(new Decimal(finInter.grand_total).toNumber()).toBe(3540);

    // GSTR-1 Report & JSON Export (Regression check for RISK-01)
    const gstr1 = await reportService.getTallyGstr1Report(companyId, '2026-12-01', '2026-12-31');
    expect(gstr1.statistics.mismatchCount).toBe(0);
    const hsnSec = gstr1.summarySections.find((s) => s.tableNo === '12');
    expect(hsnSec).toBeDefined();
    expect(Number(hsnSec!.integratedTax)).toBe(540);
    expect(Number(hsnSec!.centralTax)).toBe(162);
    expect(Number(hsnSec!.stateTax)).toBe(162);

    const gstr1Json = await reportService.exportGstr1ToJson(companyId, '2026-12-01', '2026-12-31');
    expect(gstr1Json.hsn.data[0].iamt).toBe(540);
    expect(gstr1Json.hsn.data[0].camt).toBe(162);
    expect(gstr1Json.hsn.data[0].samt).toBe(162);

    const midBal = await inventoryService.getStockBalances(companyId, whMainId);
    expect(Number(midBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(10);

    // Partial Customer Payment (1000 out of 2124)
    await paymentService.recordCustomerPayment(companyId, {
      customerId: customerIntraId,
      paymentDate: '2026-12-05',
      amount: 1000,
      paymentMethod: 'UPI',
      allocations: [{ invoiceId: finIntra.id, amount: 1000 }],
    });

    const updatedInv = await invoiceService.getInvoiceById(companyId, finIntra.id);
    expect(new Decimal(updatedInv!.paid_amount).toNumber()).toBe(1000);
    expect(new Decimal(updatedInv!.balance_amount).toNumber()).toBe(1124);
    expect(updatedInv!.status).toBe('FINALIZED');

    // Partially paid invoice cannot be edited directly
    await expect(invoiceService.updateInvoice(companyId, finIntra.id, { notes: 'Tamper after payment' })).rejects.toThrow();

    // Overpayment allocation beyond balance_amount must fail
    await expect(
      paymentService.recordCustomerPayment(companyId, {
        customerId: customerIntraId,
        paymentDate: '2026-12-06',
        amount: 2000,
        paymentMethod: 'UPI',
        allocations: [{ invoiceId: finIntra.id, amount: 2000 }],
      })
    ).rejects.toThrow();

    // Dashboard totals match
    const dash = await reportService.getDashboardMetrics(companyId);
    expect(new Decimal(dash.totalSales).toNumber()).toBe(5664); // 2124 + 3540
    expect(new Decimal(dash.totalPaymentsReceived).toNumber()).toBe(1000);
  });

  it('4. Quotation conversion & 10 concurrent invoice finalizations produce collision-free numbers', async () => {
    const q = await quotationService.createQuotation(companyId, {
      customer_id: customerIntraId,
      branch_id: branchId,
      quotation_date: '2026-12-06',
      items: [
        {
          item_id: productId,
          item_name: 'Industrial Servo Drive',
          hsn_or_sac: '85044090',
          quantity: 1,
          unit: 'NOS',
          rate: 1000,
          gst_rate: 18,
        },
      ],
    });
    const converted = await quotationService.convertToInvoice(companyId, q.id);
    expect(converted.id).toBeTruthy();

    // 10 simultaneous invoice creations + finalizations (1 unit each = 10 units, whMainId has 10 left!)
    const ops = Array.from({ length: 10 }, (_, idx) =>
      (async () => {
        const d = await invoiceService.createInvoice(companyId, {
          document_type: 'TAX_INVOICE',
          customer_id: customerIntraId,
          branch_id: branchId,
          warehouse_id: whMainId,
          invoice_date: '2026-12-07',
          items: [
            {
              item_id: productId,
              item_name: `Concurrent Unit ${idx + 1}`,
              hsn_or_sac: '85044090',
              quantity: 1,
              unit: 'NOS',
              rate: 1000,
              gst_rate: 18,
            },
          ],
        });
        return invoiceService.finalizeInvoice(companyId, d.id);
      })()
    );

    const results = await Promise.all(ops);
    const numbers = results.map((r) => r.invoice_number);
    expect(new Set(numbers).size).toBe(10);

    const mainBal = await inventoryService.getStockBalances(companyId, whMainId);
    expect(Number(mainBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(0);
    const secBal = await inventoryService.getStockBalances(companyId, whSecId);
    expect(Number(secBal.find((b: any) => b.product_id === productId)?.quantity_on_hand)).toBe(5);
  });
});
