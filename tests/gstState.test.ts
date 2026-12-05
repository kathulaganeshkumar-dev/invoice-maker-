import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import {
  normalizeStateCode,
  resolveSupplierStateCode,
  resolvePlaceOfSupplyStateCode,
  isInterStateSupply,
} from '../src/shared/gstUtils';
import { PdfEngine } from '../src/server/services/pdfEngine';
import { calculateLineItem } from '../src/server/finance/decimalCalc';

describe('Indian GST State & Inter-State Resolution', () => {
  it('normalizes 1-digit and padded state codes', () => {
    expect(normalizeStateCode('7')).toBe('07');
    expect(normalizeStateCode(' 36 ')).toBe('36');
    expect(normalizeStateCode('')).toBe('');
  });

  it('resolves legacy state names stored in state-code fields as the correct GST state', () => {
    const supplierCode = resolveSupplierStateCode(
      { state: 'Telangana', state_code: '36 - Telangana' },
      null,
    );
    const sameStateCode = resolvePlaceOfSupplyStateCode({
      placeOfSupplyCode: 'Telangana',
      placeOfSupplyState: 'Telangana',
      customerStateCode: 'Telangana (36)',
    });

    expect(supplierCode).toBe('36');
    expect(sameStateCode).toBe('36');
    expect(isInterStateSupply(supplierCode, sameStateCode, 'Telangana', 'Telangana')).toBe(false);

    const sameStateLine = calculateLineItem({ quantity: '1', rate: '100.00', gstRate: '18', isInterState: false });
    expect(sameStateLine.cgstAmount).toBe('9.00');
    expect(sameStateLine.sgstAmount).toBe('9.00');
    expect(sameStateLine.igstAmount).toBe('0.00');

    const otherStateCode = resolvePlaceOfSupplyStateCode({
      customerStateCode: 'Kerala',
      customerState: 'Kerala',
    });
    expect(isInterStateSupply(supplierCode, otherStateCode, 'Telangana', 'Kerala')).toBe(true);
    const interStateLine = calculateLineItem({ quantity: '1', rate: '100.00', gstRate: '18', isInterState: true });
    expect(interStateLine.igstAmount).toBe('18.00');
    expect(interStateLine.cgstAmount).toBe('0.00');
    expect(interStateLine.sgstAmount).toBe('0.00');
  });

  it('returns intra-state (CGST + SGST) when company and customer are in the same state (e.g., Telangana)', () => {
    const supCode = resolveSupplierStateCode(
      { state: 'Telangana', state_code: '36', gstin: '36AABCA1234F1Z5' },
      { state: 'Madhya Pradesh', state_code: '23', is_default: true },
      '23'
    );
    expect(supCode).toBe('36');

    const posCode = resolvePlaceOfSupplyStateCode({
      customerState: 'Telangana',
      customerStateCode: '',
      customerGstin: '',
      fallbackStateCode: supCode,
    });
    expect(posCode).toBe('36');
    expect(isInterStateSupply(supCode, posCode, 'Telangana', 'Telangana')).toBe(false);
  });

  it('returns inter-state (IGST) when company is in Telangana and customer is in Kerala', () => {
    const supCode = resolveSupplierStateCode(
      { state: 'Telangana', state_code: '36', gstin: '36AABCA1234F1Z5' },
      null,
      '23'
    );
    const posCode = resolvePlaceOfSupplyStateCode({
      customerState: 'Kerala',
      customerStateCode: '',
      customerGstin: '32AAACK1234B1Z2',
      fallbackStateCode: supCode,
    });
    expect(posCode).toBe('32');
    expect(isInterStateSupply(supCode, posCode, 'Telangana', 'Kerala')).toBe(true);
  });

  it('fits 10 items with long descriptions on 1 page for CGST+SGST invoice and quotation PDFs', async () => {
    const sampleItems = Array.from({ length: 10 }, (_, i) => ({
      id: `item-${i + 1}`,
      item_type: 'PRODUCT' as const,
      item_name: i % 2 === 0
        ? `Enterprise Network Setup & Firewall Configuration #${i + 1}`
        : `Cisco Catalyst 1200 24-Port Managed Switch #${i + 1}`,
      description: '24x 10/100/1000 Gigabit Ethernet Ports + 4x 1G SFP Uplinks, Smart Managed Layer 2 Switch with PoE+ Support (195W)',
      hsn_or_sac: '8517',
      quantity: '5.00',
      unit: 'NOS',
      rate: '28500.00',
      discount_percentage: '0.00',
      discount_amount: '0.00',
      is_tax_inclusive: false,
      taxable_value: '142500.00',
      gst_rate: '18.00',
      cgst_rate: '9.00',
      cgst_amount: '12825.00',
      sgst_rate: '9.00',
      sgst_amount: '12825.00',
      igst_rate: '0.00',
      igst_amount: '0.00',
      total_tax: '25650.00',
      line_total: '168150.00',
      sort_order: i,
    }));

    const company: any = {
      id: 'comp-1',
      name: 'VARUN SYSTEMS',
      state: 'Telangana',
      state_code: '36',
      gstin: '36APLPV0118G1ZU',
      bank_name: 'HDFC Bank Ltd.',
      bank_branch: 'Moosapet',
      bank_account_no: '50200048192034',
      bank_ifsc: 'HDFC0000142',
    };

    const invBytes = await PdfEngine.generateInvoicePdf(
      {
        id: 'inv-10',
        company_id: 'comp-1',
        branch_id: 'br-1',
        document_type: 'TAX_INVOICE',
        invoice_number: 'APE/2026-27/0004',
        invoice_date: '2026-12-04',
        due_date: '2026-12-19',
        customer_name: 'Tata Consultancy Tech Park',
        customer_gstin: '36AAACT3333F1Z9',
        billing_address: 'Synergy Park, Gachibowli, Hyderabad, Telangana - 500032',
        shipping_address: 'Synergy Park, Gachibowli, Hyderabad, Telangana - 500032',
        place_of_supply_state: 'Telangana',
        place_of_supply_code: '36',
        is_inter_state: false,
        is_reverse_charge: false,
        subtotal: '1425000.00',
        total_taxable_value: '1425000.00',
        total_cgst: '128250.00',
        total_sgst: '128250.00',
        total_igst: '0.00',
        total_tax: '256500.00',
        round_off: '0.00',
        grand_total: '1681500.00',
        amount_in_words: 'Rupees Sixteen Lakh Eighty One Thousand Five Hundred Only',
        status: 'FINALIZED',
        payment_status: 'UNPAID',
        paid_amount: '0.00',
        balance_amount: '1681500.00',
        items: sampleItems as any,
        top_margin_mm: 40,
        bottom_margin_mm: 54,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      { mode: 'PREPRINTED_STATIONERY', company }
    );

    const invPdf = await PDFDocument.load(invBytes);
    expect(invPdf.getPageCount()).toBe(1);

    const qBytes = await PdfEngine.generateQuotationPdf(
      {
        id: 'qt-10',
        company_id: 'comp-1',
        branch_id: 'br-1',
        quotation_number: 'QT/2026-27/0004',
        revision_number: 1,
        quotation_date: '2026-12-04',
        valid_until_date: '2026-12-19',
        customer_name: 'Tata Consultancy Tech Park',
        customer_gstin: '36AAACT3333F1Z9',
        billing_address: 'Synergy Park, Gachibowli, Hyderabad, Telangana - 500032',
        place_of_supply_state: 'Telangana',
        place_of_supply_code: '36',
        subtotal: '1425000.00',
        total_taxable_value: '1425000.00',
        total_cgst: '128250.00',
        total_sgst: '128250.00',
        total_igst: '0.00',
        total_tax: '256500.00',
        round_off: '0.00',
        grand_total: '1681500.00',
        amount_in_words: 'Rupees Sixteen Lakh Eighty One Thousand Five Hundred Only',
        status: 'DRAFT',
        items: sampleItems as any,
        top_margin_mm: 40,
        bottom_margin_mm: 54,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      } as any,
      { mode: 'PREPRINTED_STATIONERY', company }
    );

    const qPdf = await PDFDocument.load(qBytes);
    expect(qPdf.getPageCount()).toBe(1);
  });
});
