// src/server/database/seedDemo.ts - Comprehensive Demo Data Seeder for Local & Desktop Databases
import path from 'path';
import fs from 'fs';
import knex, { Knex } from 'knex';
import { runMigrations } from './migrations';
import { seedInitialData } from './seed';
import { purgeDatabaseFile } from './purge';
import { CompanyService } from '../services/companyService';
import { MasterDataService } from '../services/masterDataService';
import { QuotationService } from '../services/quotationService';
import { InvoiceService } from '../services/invoiceService';
import { PurchaseService } from '../services/purchaseService';
import { PaymentService } from '../services/paymentService';

function daysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d.toISOString().split('T')[0];
}

function daysFromNow(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

export async function seedDemoForDatabase(dbPath: string): Promise<void> {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  // Start fresh so demo data is clean and free of duplicates
  await purgeDatabaseFile(dbPath);

  const db: Knex = knex({
    client: 'sqlite3',
    connection: { filename: dbPath },
    useNullAsDefault: true,
  });

  try {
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

    // 1. Primary Demo Company
    const company1 = await companyService.createCompany({
      name: 'Apex Tech Solutions Pvt. Ltd.',
      legal_name: 'Apex Tech Solutions Private Limited',
      business_type: 'Private Limited Company',
      registered_address: 'Plot 42, MIDC Central Road, Andheri East, Mumbai, Maharashtra - 400093',
      gstin: '27AABCA1234F1Z5',
      pan: 'AABCA1234F',
      cin: 'U72900MH2020PTC345678',
      msme: 'UDYAM-MH-19-0045123',
      financial_year: '2026-27',
      state: 'Maharashtra',
      state_code: '27',
      pin_code: '400093',
      phone: '+91 98201 45678',
      email: 'billing@apextech.in',
      website: 'https://www.apextech.in',
      bank_name: 'HDFC Bank Ltd.',
      bank_account_no: '50200048192034',
      bank_ifsc: 'HDFC0000142',
      bank_branch: 'Andheri East, Mumbai',
      upi_id: 'apextech@hdfcbank',
      is_default: true,
    });

    // Secondary Demo Company (to showcase multi-company isolation)
    await companyService.createCompany({
      name: 'Bharat Industrial Supplies',
      legal_name: 'Bharat Industrial Supplies LLP',
      business_type: 'LLP',
      registered_address: '18 Industrial Estate, Sanwer Road, Indore, Madhya Pradesh - 452015',
      gstin: '23AABCB5678G1Z2',
      pan: 'AABCB5678G',
      financial_year: '2026-27',
      state: 'Madhya Pradesh',
      state_code: '23',
      pin_code: '452015',
      phone: '+91 94250 11223',
      email: 'accounts@bharatindustrial.in',
      bank_name: 'State Bank of India',
      bank_account_no: '30981234567',
      bank_ifsc: 'SBIN0004512',
      bank_branch: 'Sanwer Road, Indore',
      upi_id: 'bharatind@sbi',
      is_default: false,
    });

    const branch1 = await db('branches').where({ company_id: company1.id }).first();
    const warehouse1 = await db('warehouses').where({ company_id: company1.id }).first();

    // 2. Categories
    const catLaptops = await masterService.createCategory(
      company1.id,
      'IT Hardware & Laptops',
      'Enterprise laptops, desktops, and workstations'
    );
    const catNetwork = await masterService.createCategory(
      company1.id,
      'Networking & Power',
      'Managed switches, routers, firewalls, and UPS systems'
    );
    const catPeripherals = await masterService.createCategory(
      company1.id,
      'Office Electronics',
      'Monitors, printers, and ergonomic peripherals'
    );
    const catServices = await masterService.createCategory(
      company1.id,
      'IT & Consulting Services',
      'AMC contracts, deployment, and managed IT support'
    );

    // 3. Suppliers
    const supIngram = await masterService.createSupplier(company1.id, {
      name: 'Ingram Micro India Pvt. Ltd.',
      gstin: '27AAACI1234A1Z5',
      pan: 'AAACI1234A',
      mobile: '+91 22 4050 9000',
      email: 'orders@ingrammicro.in',
      address: 'Godrej IT Park, Vikhroli West, Mumbai - 400079',
      state: 'Maharashtra',
      state_code: '27',
      pin_code: '400079',
      payment_terms_days: 30,
      bank_name: 'ICICI Bank',
      bank_account_no: '000405019283',
      bank_ifsc: 'ICIC0000004',
    });

    const supRedington = await masterService.createSupplier(company1.id, {
      name: 'Redington India Ltd.',
      gstin: '29AAACR5678B1Z2',
      pan: 'AAACR5678B',
      mobile: '+91 80 4123 7890',
      email: 'supply@redington.co.in',
      address: 'Electronic City Phase 1, Bengaluru - 560100',
      state: 'Karnataka',
      state_code: '29',
      pin_code: '560100',
      payment_terms_days: 15,
      bank_name: 'Axis Bank',
      bank_account_no: '9180200345612',
      bank_ifsc: 'UTIB0000091',
    });

    // 4. Customers
    const custReliance = await masterService.createCustomer(company1.id, {
      name: 'Reliance Retail Ventures Ltd.',
      customer_type: 'CORPORATE',
      gstin: '27AAACR1111D1Z5',
      pan: 'AAACR1111D',
      mobile: '+91 22 3555 1000',
      email: 'procurement@relianceretail.in',
      billing_address: 'Maker Chambers IV, Nariman Point, Mumbai, Maharashtra - 400021',
      shipping_address: 'RCP Campus, Ghansoli, Navi Mumbai, Maharashtra - 400701',
      city: 'Mumbai',
      state: 'Maharashtra',
      state_code: '27',
      pin_code: '400021',
      payment_terms_days: 15,
      credit_limit: '1500000',
    });

    const custInfosys = await masterService.createCustomer(company1.id, {
      name: 'Infosys BPM Services',
      customer_type: 'CORPORATE',
      gstin: '29AAACI2222E1Z1',
      pan: 'AAACI2222E',
      mobile: '+91 80 2852 0261',
      email: 'it-ap@infosysbpm.com',
      billing_address: 'Plot 26/3, Electronics City, Hosur Road, Bengaluru, Karnataka - 560100',
      shipping_address: 'Plot 26/3, Electronics City, Hosur Road, Bengaluru, Karnataka - 560100',
      city: 'Bengaluru',
      state: 'Karnataka',
      state_code: '29',
      pin_code: '560100',
      payment_terms_days: 30,
      credit_limit: '2000000',
    });

    const custTCS = await masterService.createCustomer(company1.id, {
      name: 'Tata Consultancy Tech Park',
      customer_type: 'INFRASTRUCTURE',
      gstin: '36AAACT3333F1Z9',
      pan: 'AAACT3333F',
      mobile: '+91 40 6667 2000',
      email: 'infra.hyd@tcs-park.in',
      billing_address: 'Synergy Park, Gachibowli, Hyderabad, Telangana - 500032',
      shipping_address: 'Synergy Park, Gachibowli, Hyderabad, Telangana - 500032',
      city: 'Hyderabad',
      state: 'Telangana',
      state_code: '36',
      pin_code: '500032',
      payment_terms_days: 30,
      credit_limit: '2500000',
    });

    const custIndore = await masterService.createCustomer(company1.id, {
      name: 'Indore Smart City Corp.',
      customer_type: 'GOVERNMENT',
      gstin: '23AAACI4444G1Z3',
      pan: 'AAACI4444G',
      mobile: '+91 731 253 5500',
      email: 'it@indoresmartcity.org',
      billing_address: 'Nehru Park Road, Shivaji Nagar, Indore, Madhya Pradesh - 452001',
      city: 'Indore',
      state: 'Madhya Pradesh',
      state_code: '23',
      pin_code: '452001',
      payment_terms_days: 15,
    });

    await masterService.createCustomer(company1.id, {
      name: 'Delhi Public School Society',
      customer_type: 'EDUCATION',
      mobile: '+91 98200 99887',
      email: 'accounts@dpssociety.edu.in',
      billing_address: 'Andheri West, Mumbai, Maharashtra - 400053',
      city: 'Mumbai',
      state: 'Maharashtra',
      state_code: '27',
      pin_code: '400053',
      payment_terms_days: 0,
    });

    // 5. Products & Services (with detailed descriptions & notes)
    const prodLaptop = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'Dell Latitude 5440 Business Laptop',
      description: 'Intel Core i7 13th Gen, 16GB DDR5 RAM, 512GB NVMe SSD, 14" FHD Anti-Glare Display, Windows 11 Pro, 3-Year ProSupport Onsite Warranty',
      custom_notes: [
        'Warranty: 3 Years Dell ProSupport Onsite',
        'Includes Dell Essential Backpack & 65W Type-C Adapter',
      ],
      sku: 'DELL-LAT-5440',
      barcode: '8901234560011',
      category_id: catLaptops.id,
      unit: 'NOS',
      hsn_or_sac: '8471',
      gst_rate: '18.00',
      purchase_price: '54000.00',
      selling_price: '68500.00',
      min_selling_price: '65000.00',
      max_selling_price: '72000.00',
      minimum_stock: '5',
      current_stock: '25',
      preferred_supplier_id: supIngram.id,
    });

    const prodPrinter = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'HP LaserJet Pro MFP 4104dw Printer',
      description: 'Monochrome Laser Multifunction Printer (Print/Scan/Copy), 40 ppm, Auto-Duplex, Dual-Band Wi-Fi & Gigabit Ethernet',
      custom_notes: ['Includes 1x HP 151A Black Original Toner Cartridge'],
      sku: 'HP-LJ-4104DW',
      barcode: '8901234560028',
      category_id: catPeripherals.id,
      unit: 'NOS',
      hsn_or_sac: '8443',
      gst_rate: '18.00',
      purchase_price: '26500.00',
      selling_price: '34900.00',
      min_selling_price: '32500.00',
      max_selling_price: '36500.00',
      minimum_stock: '3',
      current_stock: '14',
      preferred_supplier_id: supRedington.id,
    });

    const prodSwitch = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'Cisco Catalyst 1200 24-Port Managed Switch',
      description: '24x 10/100/1000 Gigabit Ethernet Ports + 4x 1G SFP Uplinks, Smart Managed Layer 2 Switch with PoE+ Support (195W)',
      custom_notes: ['Rackmount ears & power cord included in box'],
      sku: 'CISCO-C1200-24P',
      barcode: '8901234560035',
      category_id: catNetwork.id,
      unit: 'NOS',
      hsn_or_sac: '8517',
      gst_rate: '18.00',
      purchase_price: '22000.00',
      selling_price: '28500.00',
      min_selling_price: '27000.00',
      max_selling_price: '30000.00',
      minimum_stock: '2',
      current_stock: '10',
      preferred_supplier_id: supIngram.id,
    });

    const prodUps = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'APC Smart-UPS 1500VA LCD',
      description: '1500VA / 1000W Pure Sine Wave Line-Interactive UPS with AVR, LCD Status Display, and Surge Protection',
      sku: 'APC-SMT1500I',
      barcode: '8901234560042',
      category_id: catNetwork.id,
      unit: 'NOS',
      hsn_or_sac: '8504',
      gst_rate: '28.00',
      purchase_price: '14500.00',
      selling_price: '19800.00',
      min_selling_price: '18500.00',
      max_selling_price: '21000.00',
      minimum_stock: '3',
      current_stock: '8',
      preferred_supplier_id: supRedington.id,
    });

    const prodMonitor = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'Samsung 27" QHD IPS Monitor (S27A600)',
      description: '27-inch QHD (2560x1440) IPS Panel, 75Hz, HDR10, Height-Adjustable Ergonomic Stand, HDMI & DisplayPort',
      sku: 'SAM-S27A600',
      barcode: '8901234560059',
      category_id: catPeripherals.id,
      unit: 'NOS',
      hsn_or_sac: '8528',
      gst_rate: '18.00',
      purchase_price: '17200.00',
      selling_price: '22900.00',
      min_selling_price: '21500.00',
      max_selling_price: '24500.00',
      minimum_stock: '4',
      current_stock: '18',
      preferred_supplier_id: supRedington.id,
    });

    const prodMouse = await masterService.createProduct(company1.id, {
      item_type: 'PRODUCT',
      name: 'Logitech MX Master 3S Wireless Mouse',
      description: '8000 DPI Darkfield Sensor, Quiet Clicks, MagSpeed Electromagnetic Scroll Wheel, USB-C Rechargeable, Multi-Device Bluetooth',
      sku: 'LOGI-MXM3S',
      barcode: '8901234560066',
      category_id: catPeripherals.id,
      unit: 'NOS',
      hsn_or_sac: '8471',
      gst_rate: '18.00',
      purchase_price: '6800.00',
      selling_price: '8995.00',
      min_selling_price: '8499.00',
      max_selling_price: '9495.00',
      minimum_stock: '5',
      current_stock: '3', // Intentionally low stock to show dashboard alert
      preferred_supplier_id: supIngram.id,
    });

    const srvAmc = await masterService.createProduct(company1.id, {
      item_type: 'SERVICE',
      name: 'Annual IT Infrastructure AMC',
      description: 'Comprehensive 12-month Preventive & Breakdown Maintenance for Servers, Workstations, and Network Switches (24x7 SLA)',
      sku: 'SRV-AMC-12M',
      category_id: catServices.id,
      unit: 'NOS',
      hsn_or_sac: '998313',
      gst_rate: '18.00',
      purchase_price: '0.00',
      selling_price: '45000.00',
      min_selling_price: '40000.00',
      max_selling_price: '55000.00',
    });

    const srvSetup = await masterService.createProduct(company1.id, {
      item_type: 'SERVICE',
      name: 'Enterprise Network Setup & Firewall Configuration',
      description: 'On-site LAN/VLAN Architecture, Wi-Fi 6 Access Point Deployment, and Next-Gen Firewall Policy Configuration',
      sku: 'SRV-NET-SETUP',
      category_id: catServices.id,
      unit: 'NOS',
      hsn_or_sac: '998314',
      gst_rate: '18.00',
      purchase_price: '0.00',
      selling_price: '25000.00',
      min_selling_price: '20000.00',
      max_selling_price: '30000.00',
    });

    // 6. Purchase Orders & Purchase Invoices
    await purchaseService.createPurchaseOrder(company1.id, {
      branch_id: branch1?.id,
      supplier_id: supIngram.id,
      supplier_name: supIngram.name,
      supplier_gstin: supIngram.gstin,
      po_date: daysAgo(18),
      expected_delivery_date: daysAgo(12),
      notes: 'Q3 Stock Replenishment - Laptops & Switches',
      items: [
        {
          product_id: prodLaptop.id,
          item_name: prodLaptop.name,
          hsn_or_sac: prodLaptop.hsn_or_sac,
          quantity: 10,
          unit: 'NOS',
          rate: 54000,
          gst_rate: 18,
        },
        {
          product_id: prodSwitch.id,
          item_name: prodSwitch.name,
          hsn_or_sac: prodSwitch.hsn_or_sac,
          quantity: 5,
          unit: 'NOS',
          rate: 22000,
          gst_rate: 18,
        },
      ],
    });

    const bill1 = await purchaseService.createPurchaseInvoice(company1.id, {
      branch_id: branch1?.id,
      warehouse_id: warehouse1?.id,
      supplier_id: supIngram.id,
      supplier_name: supIngram.name,
      supplier_gstin: supIngram.gstin,
      vendor_bill_number: 'ING-MUM-26-8841',
      bill_date: daysAgo(14),
      due_date: daysFromNow(16),
      notes: 'Inward batch verified at Mumbai Warehouse',
      items: [
        {
          product_id: prodLaptop.id,
          item_name: prodLaptop.name,
          hsn_or_sac: prodLaptop.hsn_or_sac,
          quantity: 5,
          unit: 'NOS',
          rate: 54000,
          gst_rate: 18,
        },
      ],
    });
    await purchaseService.finalizePurchaseInvoice(company1.id, bill1.id);

    const bill2 = await purchaseService.createPurchaseInvoice(company1.id, {
      branch_id: branch1?.id,
      warehouse_id: warehouse1?.id,
      supplier_id: supRedington.id,
      supplier_name: supRedington.name,
      supplier_gstin: supRedington.gstin,
      vendor_bill_number: 'RED-BLR-26-3319',
      bill_date: daysAgo(7),
      due_date: daysFromNow(8),
      notes: 'Printers & Monitors procurement',
      items: [
        {
          product_id: prodPrinter.id,
          item_name: prodPrinter.name,
          hsn_or_sac: prodPrinter.hsn_or_sac,
          quantity: 4,
          unit: 'NOS',
          rate: 26500,
          gst_rate: 18,
        },
        {
          product_id: prodMonitor.id,
          item_name: prodMonitor.name,
          hsn_or_sac: prodMonitor.hsn_or_sac,
          quantity: 6,
          unit: 'NOS',
          rate: 17200,
          gst_rate: 18,
        },
      ],
    });
    await purchaseService.finalizePurchaseInvoice(company1.id, bill2.id);

    // Supplier Payment against Bill #1
    await paymentService.recordSupplierPayment(company1.id, {
      branchId: branch1?.id,
      supplierId: supIngram.id,
      amount: bill1.grand_total,
      paymentMethod: 'BANK_TRANSFER',
      bankAccount: 'HDFC Bank - 50200048192034',
      vendorBankAccount: 'ICICI Bank - 000405019283',
      paymentDate: daysAgo(10),
      referenceNumber: 'NEFT26120499812',
      notes: 'Full settlement for ING-MUM-26-8841',
      allocations: [{ billId: bill1.id, amount: bill1.grand_total }],
    });

    // 7. Quotations
    const quote1 = await quotationService.createQuotation(company1.id, {
      branch_id: branch1?.id,
      customer_id: custReliance.id,
      quotation_date: daysAgo(12),
      valid_until: daysFromNow(18),
      subject: 'Supply of Dell Business Laptops & Network Switches',
      items: [
        {
          item_id: prodLaptop.id,
          item_type: 'PRODUCT',
          item_name: prodLaptop.name,
          description: prodLaptop.description,
          hsn_or_sac: prodLaptop.hsn_or_sac,
          quantity: 5,
          unit: 'NOS',
          rate: 68500,
          gst_rate: 18,
        },
        {
          item_id: srvSetup.id,
          item_type: 'SERVICE',
          item_name: srvSetup.name,
          description: srvSetup.description,
          hsn_or_sac: srvSetup.hsn_or_sac,
          quantity: 1,
          unit: 'NOS',
          rate: 25000,
          gst_rate: 18,
        },
      ],
    });
    await quotationService.updateQuotationStatus(company1.id, quote1.id, 'ACCEPTED');

    const quote2 = await quotationService.createQuotation(company1.id, {
      branch_id: branch1?.id,
      customer_id: custInfosys.id,
      quotation_date: daysAgo(5),
      valid_until: daysFromNow(25),
      subject: 'Office Printers, Monitors & Annual AMC Proposal',
      items: [
        {
          item_id: prodPrinter.id,
          item_type: 'PRODUCT',
          item_name: prodPrinter.name,
          description: prodPrinter.description,
          hsn_or_sac: prodPrinter.hsn_or_sac,
          quantity: 3,
          unit: 'NOS',
          rate: 34900,
          gst_rate: 18,
        },
        {
          item_id: srvAmc.id,
          item_type: 'SERVICE',
          item_name: srvAmc.name,
          description: srvAmc.description,
          hsn_or_sac: srvAmc.hsn_or_sac,
          quantity: 1,
          unit: 'NOS',
          rate: 45000,
          gst_rate: 18,
        },
      ],
    });
    await quotationService.updateQuotationStatus(company1.id, quote2.id, 'SENT');

    await quotationService.createQuotation(company1.id, {
      branch_id: branch1?.id,
      customer_id: custIndore.id,
      quotation_date: daysAgo(1),
      valid_until: daysFromNow(14),
      subject: 'Smart City Command Center Power Backup & Displays',
      items: [
        {
          item_id: prodUps.id,
          item_type: 'PRODUCT',
          item_name: prodUps.name,
          description: prodUps.description,
          hsn_or_sac: prodUps.hsn_or_sac,
          quantity: 4,
          unit: 'NOS',
          rate: 19800,
          gst_rate: 28,
        },
        {
          item_id: prodMonitor.id,
          item_type: 'PRODUCT',
          item_name: prodMonitor.name,
          description: prodMonitor.description,
          hsn_or_sac: prodMonitor.hsn_or_sac,
          quantity: 6,
          unit: 'NOS',
          rate: 22900,
          gst_rate: 18,
        },
      ],
    });

    // 8. Invoices (Finalized Paid, Partially Paid, Unpaid, and Draft)
    const inv1 = await invoiceService.createInvoice(company1.id, {
      branch_id: branch1?.id,
      customer_id: custReliance.id,
      invoice_date: daysAgo(10),
      due_date: daysFromNow(5),
      reference_number: 'PO/RRV/2026/1042',
      items: [
        {
          item_id: prodLaptop.id,
          item_type: 'PRODUCT',
          item_name: prodLaptop.name,
          description: prodLaptop.description,
          hsn_or_sac: prodLaptop.hsn_or_sac,
          quantity: 4,
          unit: 'NOS',
          rate: 68500,
          gst_rate: 18,
        },
        {
          item_id: srvSetup.id,
          item_type: 'SERVICE',
          item_name: srvSetup.name,
          description: srvSetup.description,
          hsn_or_sac: srvSetup.hsn_or_sac,
          quantity: 1,
          unit: 'NOS',
          rate: 25000,
          gst_rate: 18,
        },
      ],
    });
    const finalInv1 = await invoiceService.finalizeInvoice(company1.id, inv1.id);

    const inv2 = await invoiceService.createInvoice(company1.id, {
      branch_id: branch1?.id,
      customer_id: custInfosys.id,
      invoice_date: daysAgo(6),
      due_date: daysFromNow(24),
      reference_number: 'INFY-PO-8892',
      items: [
        {
          item_id: prodSwitch.id,
          item_type: 'PRODUCT',
          item_name: prodSwitch.name,
          description: prodSwitch.description,
          hsn_or_sac: prodSwitch.hsn_or_sac,
          quantity: 3,
          unit: 'NOS',
          rate: 28500,
          gst_rate: 18,
        },
        {
          item_id: prodMonitor.id,
          item_type: 'PRODUCT',
          item_name: prodMonitor.name,
          description: prodMonitor.description,
          hsn_or_sac: prodMonitor.hsn_or_sac,
          quantity: 5,
          unit: 'NOS',
          rate: 22900,
          gst_rate: 18,
        },
      ],
    });
    const finalInv2 = await invoiceService.finalizeInvoice(company1.id, inv2.id);

    const inv3 = await invoiceService.createInvoice(company1.id, {
      branch_id: branch1?.id,
      customer_id: custTCS.id,
      invoice_date: daysAgo(2),
      due_date: daysFromNow(28),
      reference_number: 'TCS-HYD-2026-310',
      items: [
        {
          item_id: prodPrinter.id,
          item_type: 'PRODUCT',
          item_name: prodPrinter.name,
          description: prodPrinter.description,
          hsn_or_sac: prodPrinter.hsn_or_sac,
          quantity: 2,
          unit: 'NOS',
          rate: 34900,
          gst_rate: 18,
        },
        {
          item_id: srvAmc.id,
          item_type: 'SERVICE',
          item_name: srvAmc.name,
          description: srvAmc.description,
          hsn_or_sac: srvAmc.hsn_or_sac,
          quantity: 1,
          unit: 'NOS',
          rate: 45000,
          gst_rate: 18,
        },
      ],
    });
    await invoiceService.finalizeInvoice(company1.id, inv3.id);

    // Draft Invoice #4
    await invoiceService.createInvoice(company1.id, {
      branch_id: branch1?.id,
      customer_id: custIndore.id,
      invoice_date: daysAgo(0),
      due_date: daysFromNow(15),
      reference_number: 'DRAFT-ISC-01',
      items: [
        {
          item_id: prodUps.id,
          item_type: 'PRODUCT',
          item_name: prodUps.name,
          description: prodUps.description,
          hsn_or_sac: prodUps.hsn_or_sac,
          quantity: 2,
          unit: 'NOS',
          rate: 19800,
          gst_rate: 28,
        },
      ],
    });

    // 9. Customer Payments (Full payment for Inv1, Partial payment for Inv2)
    await paymentService.recordCustomerPayment(company1.id, {
      branchId: branch1?.id,
      customerId: custReliance.id,
      amount: finalInv1.grand_total,
      paymentMethod: 'BANK_TRANSFER',
      bankAccount: 'HDFC Bank - 50200048192034',
      paymentDate: daysAgo(8),
      referenceNumber: 'RTGS26120477101',
      notes: 'Full payment received for ' + finalInv1.invoice_number,
      allocations: [{ invoiceId: finalInv1.id, amount: finalInv1.grand_total }],
    });

    await paymentService.recordCustomerPayment(company1.id, {
      branchId: branch1?.id,
      customerId: custInfosys.id,
      amount: '100000.00',
      paymentMethod: 'BANK_TRANSFER',
      bankAccount: 'HDFC Bank - 50200048192034',
      paymentDate: daysAgo(3),
      referenceNumber: 'NEFT26120455209',
      notes: 'Part payment (50% advance) against ' + finalInv2.invoice_number,
      allocations: [{ invoiceId: finalInv2.id, amount: '100000.00' }],
    });

    console.log(`[DemoSeed] Successfully seeded complete demo data into: ${dbPath}`);
  } finally {
    await db.destroy();
  }
}

async function main() {
  const targets = [
    path.join(process.cwd(), 'data', 'invoice_manager.sqlite3'),
  ];
  const appData = process.env.APPDATA;
  if (appData) {
    targets.push(path.join(appData, 'enterprise-invoice-manager', 'data', 'invoice_manager.sqlite3'));
    targets.push(path.join(appData, 'Enterprise Management', 'data', 'invoice_manager.sqlite3'));
  }

  for (const target of targets) {
    await seedDemoForDatabase(target);
  }
}

if (require.main === module) {
  main()
    .then(() => {
      console.log('[DemoSeed] All target databases seeded with demo data.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('[DemoSeed] Failed:', err);
      process.exit(1);
    });
}
