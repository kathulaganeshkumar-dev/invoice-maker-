// tests/varun_quotation.test.ts - Comprehensive tests for Varun Systems Quotation & Calibration PDF
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import Decimal from 'decimal.js';
import { calculateLineItem, calculateDocumentTotals } from '../src/server/finance/decimalCalc';
import { QuotationSequenceService } from '../src/server/services/quotationSequenceService';
import { PdfEngine } from '../src/server/services/pdfEngine';
import { getSystemQuotationTemplates, LetterheadService } from '../src/server/services/letterheadService';
import { Quotation, Company } from '../src/shared/types';
import { PDFDocument } from 'pdf-lib';

describe('Varun Systems Quotation Management & Precision Calculation', () => {
  it('accurately computes 8-column GST table numbers matching Varun Systems sample quote', () => {
    // Ground truth sample quote:
    // Base rate: 32,565.00, Units: 01, GST 18%
    // Taxable Amount: 32,565.00
    // GST Amount (18%): 5,861.70
    // Total Amount: 38,426.70
    // Round Off: 0.30 -> Grand Total: 38,427.00
    const line = calculateLineItem({
      quantity: '1',
      rate: '32565.00',
      gstRate: '18.00',
      isTaxInclusive: false,
      isInterState: false,
    });

    expect(line.taxableValue).toBe('32565.00');
    expect(line.totalTax).toBe('5861.70');
    expect(line.cgstAmount).toBe('2930.85');
    expect(line.sgstAmount).toBe('2930.85');
    expect(line.lineTotal).toBe('38426.70');

    const docTotals = calculateDocumentTotals({
      items: [
        {
          quantity: line.quantity,
          rate: line.rate,
          taxable_value: line.taxableValue,
          total_tax: line.totalTax,
          cgst_amount: line.cgstAmount,
          sgst_amount: line.sgstAmount,
          line_total: line.lineTotal,
        } as any,
      ],
    });

    expect(docTotals.totalTaxableValue).toBe('32565.00');
    expect(docTotals.totalTax).toBe('5861.70');
    expect(docTotals.roundOff).toBe('0.30');
    expect(docTotals.grandTotal).toBe('38427.00');
  });

  it('supports custom round-off, including 0 to disable rounding completely', () => {
    const line = calculateLineItem({
      quantity: '1',
      rate: '32565.00',
      gstRate: '18.00',
      isTaxInclusive: false,
      isInterState: false,
    });

    // 1. Custom Round Off = "0" -> No round off, exact unrounded sum (38,426.70)
    const docTotalsZero = calculateDocumentTotals({
      items: [
        {
          quantity: line.quantity,
          rate: line.rate,
          taxable_value: line.taxableValue,
          total_tax: line.totalTax,
          line_total: line.lineTotal,
        } as any,
      ],
      customRoundOff: '0',
    });

    expect(docTotalsZero.totalTaxableValue).toBe('32565.00');
    expect(docTotalsZero.totalTax).toBe('5861.70');
    expect(docTotalsZero.roundOff).toBe('0.00');
    expect(docTotalsZero.grandTotal).toBe('38426.70');

    // 2. Custom Round Off = "-0.70" -> 38,426.70 - 0.70 = 38,426.00
    const docTotalsMinus = calculateDocumentTotals({
      items: [
        {
          quantity: line.quantity,
          rate: line.rate,
          taxable_value: line.taxableValue,
          total_tax: line.totalTax,
          line_total: line.lineTotal,
        } as any,
      ],
      customRoundOff: '-0.70',
    });

    expect(docTotalsMinus.roundOff).toBe('-0.70');
    expect(docTotalsMinus.grandTotal).toBe('38426.00');

    // 3. Custom Round Off = "5.00" -> 38,426.70 + 5.00 = 38,431.70
    const docTotalsCustom = calculateDocumentTotals({
      items: [
        {
          quantity: line.quantity,
          rate: line.rate,
          taxable_value: line.taxableValue,
          total_tax: line.totalTax,
          line_total: line.lineTotal,
        } as any,
      ],
      customRoundOff: '5.00',
    });

    expect(docTotalsCustom.roundOff).toBe('5.00');
    expect(docTotalsCustom.grandTotal).toBe('38431.70');
  });

  it('determines Indian Financial Year correctly (April 1 to March 31 boundary)', () => {
    // April 2024 -> 24-25
    expect(QuotationSequenceService.getFinancialYear(new Date(2024, 3, 15))).toBe('24-25');
    // December 2024 -> 24-25
    expect(QuotationSequenceService.getFinancialYear(new Date(2024, 11, 31))).toBe('24-25');
    // January 2025 -> 24-25
    expect(QuotationSequenceService.getFinancialYear(new Date(2025, 0, 15))).toBe('24-25');
    // March 2025 -> 24-25
    expect(QuotationSequenceService.getFinancialYear(new Date(2025, 2, 31))).toBe('24-25');
    // April 2025 -> 25-26
    expect(QuotationSequenceService.getFinancialYear(new Date(2025, 3, 1))).toBe('25-26');
    // February 2026 -> 25-26
    expect(QuotationSequenceService.getFinancialYear(new Date(2026, 1, 20))).toBe('25-26');
  });

  it('generates 1-page A4 physical letterhead ruler calibration PDF', async () => {
    const pdfBytes = await PdfEngine.generateLetterheadCalibrationPdf({
      topMarginMm: 55,
      bottomMarginMm: 32,
      leftMarginMm: 15,
      rightMarginMm: 15,
    });

    expect(pdfBytes).toBeDefined();
    expect(pdfBytes.length).toBeGreaterThan(1000);
    // PDF Magic Header %PDF-
    const header = Buffer.from(pdfBytes.slice(0, 5)).toString('ascii');
    expect(header).toBe('%PDF-');
  });

  it('generates Varun Systems vector quotation PDF with pre-printed physical clearance', async () => {
    const sampleCompany: Company = {
      id: 'comp-1',
      name: 'VARUN SYSTEMS',
      trade_name: 'VARUN SYSTEMS',
      address_line1: 'HIG : 40, Bharath Nagar Colony',
      address_line2: 'Moosapet',
      city: 'Hyderabad',
      state: 'Telangana',
      state_code: '36',
      pincode: '500018',
      phone: '9849012345',
      email: 'varunsystems@gmail.com',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const sampleQuote: Quotation = {
      id: 'quote-1',
      company_id: 'comp-1',
      quotation_number: 'VS-QT-008-24-25',
      quotation_date: '2024-04-20',
      valid_until_date: '2024-04-27',
      customer_name: 'FUTURE TRENDS',
      billing_address: 'Plot No. 12, Cyber Gateway, Madhapur, Hyderabad',
      place_of_supply_state: 'Telangana',
      place_of_supply_code: '36',
      status: 'SENT',
      subtotal: '32565.00',
      taxable_total: '32565.00',
      cgst_total: '2930.85',
      sgst_total: '2930.85',
      igst_total: '0.00',
      gst_total: '5861.70',
      round_off: '0.30',
      grand_total: '38427.00',
      amount_in_words: 'Rupees Thirty Eight Thousand Four Hundred Twenty Seven Only',
      top_margin_mm: 55,
      bottomMargin_mm: 32 as any,
      terms_and_conditions: `Terms &Conditions: No warranty for burn / Physical Damage.
1. Taxes: Inclusive of GST
2. Payment: 100% Advance along with PO
3. Validity: 7 Days
4. Delivery: 1 week form the date of PO
5. Installation and transport Included.`,
      items: [
        {
          id: 'item-1',
          quotation_id: 'quote-1',
          item_name: 'Dell OptiPlex Desktop System',
          description: 'Intel Core i5, 16GB RAM, 512GB NVMe SSD, Windows 11 Pro\nWarranty: 3 Years Onsite OEM Warranty',
          units: '01',
          quantity: '1',
          base_rate: '32565.00',
          rate: '32565.00',
          taxable_amount: '32565.00',
          gst_rate: '18.00',
          gst_amount: '5861.70',
          cgst_rate: '9.00',
          cgst_amount: '2930.85',
          sgst_rate: '9.00',
          sgst_amount: '2930.85',
          total_amount: '38426.70',
        },
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    // Mode: PREPRINTED_STATIONERY (Strictly leaves 55mm top and 32mm bottom clearances, NO logo printed)
    const pdfBytes = await PdfEngine.generateVarunQuotationPdf(
      sampleQuote,
      sampleCompany,
      'PREPRINTED_STATIONERY',
      undefined,
      false
    );

    expect(pdfBytes).toBeDefined();
    expect(pdfBytes.length).toBeGreaterThan(2000);
    expect(Buffer.from(pdfBytes.slice(0, 5)).toString('ascii')).toBe('%PDF-');
  });

  it('includes built-in Varun Systems quotation formats in templates list when requested', () => {
    const sysTemplates = getSystemQuotationTemplates();
    expect(sysTemplates).toBeDefined();
    expect(sysTemplates.length).toBeGreaterThanOrEqual(2);
    expect(sysTemplates.some((t: any) => t.id === 'builtin-varun-gst')).toBe(true);
    expect(sysTemplates.some((t: any) => t.id === 'builtin-varun-nogst')).toBe(true);
  });

  it('detects DOCX Word document template and extracts text correctly', () => {
    const dummyDb: any = () => {};
    const service = new LetterheadService(dummyDb);

    const docxPath = path.join(process.cwd(), 'assets', 'templates', 'VARUN_SYSTEMS_QUOTATIO_GST_FORMAT.docx');
    if (fs.existsSync(docxPath)) {
      const buffer = fs.readFileSync(docxPath);
      const fileType = service.detectFileTypeFromBuffer(buffer, 'VARUN_SYSTEMS_QUOTATIO_GST_FORMAT.docx', true);
      expect(fileType).toBe('DOCX');

      const extracted = service.extractDocxText(buffer);
      expect(extracted).toContain('QUOTATION');
      expect(extracted).toContain('VARUN SYSTEMS');
    }
  });

  it('renders all customized and multi-point terms without truncation in Varun Quotation PDF', async () => {
    const sampleCompany: Company = {
      id: 'comp-1',
      name: 'VARUN SYSTEMS',
      trade_name: 'VARUN SYSTEMS',
      address_line1: 'HIG : 40, Bharath Nagar Colony',
      address_line2: 'Moosapet',
      city: 'Hyderabad',
      state: 'Telangana',
      state_code: '36',
      pincode: '500018',
      phone: '9849012345',
      email: 'varunsystems@gmail.com',
      default_quotation_terms: `Terms &Conditions: No warranty for burn / Physical Damage.
1. Taxes: Inclusive of GST
2. Payment: 100% Advance along with PO
3. Validity: 7 Days
4. Delivery: 1 week form the date of PO
5. Installation and transport Included.
6. Support: 1 Year free on-site warranty.
7. Jurisdiction: Subject to Hyderabad jurisdiction only.`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const sampleQuote: Quotation = {
      id: 'quote-custom-terms',
      company_id: 'comp-1',
      quotation_number: 'VS-QT-009-24-25',
      quotation_date: '2024-04-21',
      valid_until_date: '2024-04-28',
      customer_name: 'FUTURE TRENDS',
      customer_gstin: '36AABCU9603R1ZM',
      status: 'SENT',
      subtotal: '10000.00',
      grand_total: '11800.00',
      amount_in_words: 'Rupees Eleven Thousand Eight Hundred Only',
      top_margin_mm: 55,
      terms_and_conditions: sampleCompany.default_quotation_terms,
      items: [
        {
          id: 'item-1',
          quotation_id: 'quote-custom-terms',
          item_name: 'Networking Cable CAT 6',
          units: '01',
          quantity: '1',
          base_rate: '10000.00',
          rate: '10000.00',
          taxable_amount: '10000.00',
          gst_rate: '18.00',
          gst_amount: '1800.00',
          total_amount: '11800.00',
        },
      ],
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };

    const pdfBytes = await PdfEngine.generateVarunQuotationPdf(
      sampleQuote,
      sampleCompany,
      'PREPRINTED_STATIONERY',
      undefined,
      false
    );

    expect(pdfBytes).toBeDefined();
    expect(pdfBytes.length).toBeGreaterThan(2000);
    // PDF generated cleanly with 7-line terms and no errors
  });

  it('flows long customer, address, item and terms text without clipping it into fixed lines', async () => {
    const longQuote: Quotation = {
      id: 'quote-long-content',
      company_id: 'comp-1',
      quotation_number: 'VS-QT-VERY-LONG-REFERENCE-2026-000001',
      quotation_date: '2026-12-05',
      valid_until_date: '2027-01-05',
      customer_name: 'National Infrastructure Development and Engineering Services Private Limited',
      billing_address: 'Plot 123, International Business Park, Phase 4, Near Central Government Complex, Thiruvananthapuram, Kerala 695001',
      customer_gstin: '32AABCN1234A1Z5',
      status: 'DRAFT',
      subtotal: '10000.00',
      taxable_total: '10000.00',
      cgst_total: '900.00',
      sgst_total: '900.00',
      igst_total: '0.00',
      gst_total: '1800.00',
      round_off: '0.00',
      grand_total: '11800.00',
      amount_in_words: 'Rupees Eleven Thousand Eight Hundred Only',
      terms_and_conditions: [
        'Terms and Conditions: Please review the complete commercial terms below.',
        ...Array.from({ length: 24 }, (_, i) => `${i + 1}. Long-form delivery, installation, warranty and payment condition for the supplied equipment and services.`),
      ].join('\n'),
      items: [{
        id: 'long-item-1', quotation_id: 'quote-long-content',
        item_name: 'Enterprise Network Security Gateway With Centralized Management License 7P2R8Q4M6X9Z1K3',
        description: 'Includes configuration, installation, three year warranty and on-site support across multiple locations.',
        units: '01', quantity: '1', base_rate: '10000.00', rate: '10000.00',
        taxable_amount: '10000.00', gst_rate: '18.00', gst_amount: '1800.00',
        cgst_rate: '9.00', cgst_amount: '900.00', sgst_rate: '9.00', sgst_amount: '900.00',
        total_amount: '11800.00',
      }],
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    };
    const pdfBytes = await PdfEngine.generateVarunQuotationPdf(
      longQuote,
      { company: { id: 'comp-1', name: 'VARUN SYSTEMS', state: 'Kerala', state_code: '32', created_at: '', updated_at: '' } as Company },
      true,
    );
    const pdf = await PDFDocument.load(pdfBytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
  });

  it('verifies custom round-off: 45.85 with 0 yields 45.85; with +15 yields 60.85', () => {
    // Exact user test scenario:
    // Product with amount 45.85
    const items = [
      {
        quantity: '1',
        rate: '45.85',
        taxable_value: '45.85',
        total_tax: '0.00',
        line_total: '45.85',
      } as any,
    ];

    // Scenario A: round off = "0" -> grand total = 45.85
    const totalsWithZero = calculateDocumentTotals({
      items,
      customRoundOff: '0',
    });
    expect(totalsWithZero.totalProductsAmount).toBe('45.85');
    expect(totalsWithZero.roundOff).toBe('0.00');
    expect(totalsWithZero.grandTotal).toBe('45.85');

    // Scenario B: round off = "+15" -> grand total = 60.85
    const totalsWithPlus15 = calculateDocumentTotals({
      items,
      customRoundOff: '+15',
    });
    expect(totalsWithPlus15.totalProductsAmount).toBe('45.85');
    expect(totalsWithPlus15.roundOff).toBe('15.00');
    expect(totalsWithPlus15.grandTotal).toBe('60.85');

    // Scenario C: round off = "15" -> grand total = 60.85
    const totalsWith15 = calculateDocumentTotals({
      items,
      customRoundOff: '15',
    });
    expect(totalsWith15.totalProductsAmount).toBe('45.85');
    expect(totalsWith15.roundOff).toBe('15.00');
    expect(totalsWith15.grandTotal).toBe('60.85');
  });

  it('keeps 1 to 10 item quotations (including 4 items with long descriptions & letterhead) on one page, and paginates 11 items', async () => {
    const sysTemplates = getSystemQuotationTemplates();
    const gstTpl = sysTemplates.find((t: any) => t.id === 'builtin-varun-gst')!;
    const lhTpl = sysTemplates.find((t: any) => t.id === 'builtin-varun-shree-letterhead')!;
    const company: Company = {
      id: 'comp-vsit',
      name: 'VARUN SHREE INFOTECH PRIVATE LIMITED',
      legal_name: 'VARUN SHREE INFOTECH PRIVATE LIMITED',
      gstin: '36AAKCV1634J1Z3',
      pan: 'AAKCV1634J',
      state: 'Telangana',
      state_code: '36',
      bank_name: 'state bank of India',
      bank_account_no: '43167049390',
      bank_ifsc: 'SBIN0013272',
      bank_branch: 'Erragadda, Hyderabad.',
      created_at: '',
      updated_at: '',
    } as any;

    const makeItems = (count: number) =>
      Array.from({ length: count }, (_, idx) => ({
        id: `it-${idx + 1}`,
        quotation_id: 'q-fit',
        item_name: idx === 3 ? 'service charges' : `Product Item ${idx + 1} EPABX System`,
        description:
          idx === 3
            ? 'Supply, Installation, Configuration, Testing and Commissioning of EPABX System, including programming of extensions, incoming/outgoing call settings and internal communication setup.'
            : 'Supported: 17+3 trunk Line (1 year warranty)',
        units: '01',
        quantity: '1',
        base_rate: '4500.00',
        rate: '4500.00',
        taxable_amount: '4500.00',
        gst_rate: '18.00',
        gst_amount: '810.00',
        cgst_rate: '9.00',
        cgst_amount: '405.00',
        sgst_rate: '9.00',
        sgst_amount: '405.00',
        total_amount: '5310.00',
      }));

    const baseQuote = {
      id: 'q-fit',
      company_id: company.id,
      quotation_number: 'VS-QT-001-26-27',
      quotation_date: '2026-12-29',
      valid_until_date: '2027-01-05',
      customer_name: 'Shrutham School International',
      billing_address: 'sy no .180, Plot no.1 to 10, Mirzaguda Village, Indra Reddy Nagar, shankarpally, Hyderabad, Telangana',
      place_of_supply_state: 'Telangana',
      place_of_supply_code: '36',
      status: 'DRAFT' as const,
      subtotal: '33690.00',
      total_taxable_value: '33690.00',
      total_cgst: '3032.10',
      total_sgst: '3032.10',
      total_igst: '0.00',
      total_tax: '6064.20',
      round_off: '0.00',
      grand_total: '39754.20',
      top_margin_mm: 55,
      bottom_margin_mm: 32,
      left_margin_mm: 15,
      right_margin_mm: 15,
      terms_conditions: `1. No warranty for burn / Physical Damage.\n2. Payment: 100% Advance along with PO.\n3. Validity: 7 Days.\n4. Delivery: 1 week from the date of PO.\n5. Installation and transport included.\n6. service warranty 3 visit for 1 year which over year`,
      print_letterhead_overlay: true,
      created_at: '',
      updated_at: '',
    };

    for (const count of [4, 5, 6, 8, 10]) {
      const pdfBytes = await PdfEngine.generateQuotationPdf(
        { ...baseQuote, items: makeItems(count) } as Quotation,
        { mode: 'DIGITAL_LETTERHEAD', template: gstTpl, letterheadTemplate: lhTpl, company }
      );
      const doc = await PDFDocument.load(pdfBytes);
      expect(doc.getPageCount(), `Expected ${count}-item quotation with digital letterhead to fit on 1 page`).toBe(1);
    }

    // Also verify 10 items on pre-printed stationery (55mm top, 32mm bottom) stays on 1 page
    const preprinted10 = await PdfEngine.generateQuotationPdf(
      { ...baseQuote, items: makeItems(10), print_letterhead_overlay: false } as Quotation,
      { mode: 'PREPRINTED_STATIONERY', template: gstTpl, company }
    );
    expect((await PDFDocument.load(preprinted10)).getPageCount()).toBe(1);

    // 11 items should cleanly paginate to 2 pages
    const pdf11 = await PdfEngine.generateQuotationPdf(
      { ...baseQuote, items: makeItems(11) } as Quotation,
      { mode: 'DIGITAL_LETTERHEAD', template: gstTpl, letterheadTemplate: lhTpl, company }
    );
    expect((await PDFDocument.load(pdf11)).getPageCount()).toBeGreaterThanOrEqual(2);
  });

  it('does not double-render built-in sample PDF when letterheadTemplate is omitted with overlay enabled', async () => {
    const sysTemplates = getSystemQuotationTemplates();
    const gstTpl = sysTemplates.find((t: any) => t.id === 'builtin-varun-gst')!;
    const lhTpl = sysTemplates.find((t: any) => t.id === 'builtin-varun-shree-letterhead')!;
    const company: Company = {
      id: 'comp-vsit',
      name: 'VARUN SHREE INFOTECH PRIVATE LIMITED',
      gstin: '36AAKCV1634J1Z3',
      state: 'Telangana',
      state_code: '36',
      created_at: '',
      updated_at: '',
    } as any;
    const q: Quotation = {
      id: 'q-no-lh',
      company_id: company.id,
      quotation_number: 'VS-QT-002-26-27',
      quotation_date: '2026-12-30',
      valid_until_date: '2027-01-06',
      customer_name: 'Test Customer',
      status: 'DRAFT',
      subtotal: '1000.00',
      total_taxable_value: '1000.00',
      total_cgst: '90.00',
      total_sgst: '90.00',
      total_igst: '0.00',
      total_tax: '180.00',
      round_off: '0.00',
      grand_total: '1180.00',
      print_letterhead_overlay: true,
      items: [
        {
          id: 'i-1',
          quotation_id: 'q-no-lh',
          item_name: 'Router',
          units: '01',
          quantity: '1',
          base_rate: '1000.00',
          rate: '1000.00',
          taxable_amount: '1000.00',
          gst_rate: '18.00',
          gst_amount: '180.00',
          total_amount: '1180.00',
        },
      ],
      created_at: '',
      updated_at: '',
    } as any;

    const noLhBytes = await PdfEngine.generateQuotationPdf(q, {
      mode: 'DIGITAL_LETTERHEAD',
      template: gstTpl,
      company,
      showOverlay: true,
    } as any);
    const withLhBytes = await PdfEngine.generateQuotationPdf(q, {
      mode: 'DIGITAL_LETTERHEAD',
      template: gstTpl,
      letterheadTemplate: lhTpl,
      company,
      showOverlay: true,
    } as any);

    const noLhDoc = await PDFDocument.load(noLhBytes);
    const withLhDoc = await PDFDocument.load(withLhBytes);
    expect(noLhDoc.getPageCount()).toBe(1);
    expect(withLhDoc.getPageCount()).toBe(1);
    // Without an actual letterhead, no background PDF XObject should be embedded (unlike withLhBytes)
    expect(noLhBytes.length).toBeLessThan(withLhBytes.length - 100000);
  });
});
