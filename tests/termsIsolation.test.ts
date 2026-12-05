import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import knex, { Knex } from 'knex';
import { runMigrations } from '../src/server/database/migrations';
import { CompanyService } from '../src/server/services/companyService';

describe('Terms & Conditions Document Type Isolation', () => {
  let db: Knex;
  let companyService: CompanyService;
  let companyId: string;

  beforeAll(async () => {
    db = knex({
      client: 'sqlite3',
      connection: { filename: ':memory:' },
      useNullAsDefault: true,
    });
    await db.raw('PRAGMA foreign_keys = ON');
    await runMigrations(db);
    companyService = new CompanyService(db);
    const comp = await companyService.createCompany({
      name: 'Terms Test Co.',
      state: 'Telangana',
      state_code: '36',
    });
    companyId = comp.id;
  });

  afterAll(async () => {
    await db.destroy();
  });

  it('keeps INVOICE, QUOTATION, DEBIT_NOTE, and CREDIT_NOTE terms strictly isolated while showing all in Settings', async () => {
    const invPoints = await companyService.getTermsPoints(companyId, 'INVOICE');
    const quotePoints = await companyService.getTermsPoints(companyId, 'QUOTATION');

    expect(invPoints.length).toBeGreaterThan(0);
    expect(quotePoints.length).toBeGreaterThan(0);
    expect(invPoints.every((p) => p.doc_type === 'INVOICE')).toBe(true);
    expect(quotePoints.every((p) => p.doc_type === 'QUOTATION')).toBe(true);

    // Save new points under DEBIT_NOTE and CREDIT_NOTE
    await companyService.createTermsPoint(companyId, 'Debit note adjustment within 7 days.', 'DEBIT_NOTE');
    await companyService.createTermsPoint(companyId, 'Credit note valid against next invoice.', 'CREDIT_NOTE');
    await companyService.createTermsPoint(companyId, 'Common clause text', 'DEBIT_NOTE');
    await companyService.createTermsPoint(companyId, 'Common clause text', 'CREDIT_NOTE');

    const invAfter = await companyService.getTermsPoints(companyId, 'INVOICE');
    const quoteAfter = await companyService.getTermsPoints(companyId, 'QUOTATION');
    const debitAfter = await companyService.getTermsPoints(companyId, 'DEBIT_NOTE');
    const creditAfter = await companyService.getTermsPoints(companyId, 'CREDIT_NOTE');

    expect(invAfter.some((p) => p.doc_type !== 'INVOICE')).toBe(false);
    expect(quoteAfter.some((p) => p.doc_type !== 'QUOTATION')).toBe(false);
    expect(debitAfter.map((p) => p.text)).toContain('Debit note adjustment within 7 days.');
    expect(debitAfter.map((p) => p.text)).not.toContain('Credit note valid against next invoice.');
    expect(creditAfter.map((p) => p.text)).toContain('Credit note valid against next invoice.');
    expect(creditAfter.map((p) => p.text)).not.toContain('Debit note adjustment within 7 days.');

    // Settings (no docType) returns ALL points across all document types
    const allInSettings = await companyService.getTermsPoints(companyId);
    const types = new Set(allInSettings.map((p) => p.doc_type));
    expect(types.has('INVOICE')).toBe(true);
    expect(types.has('QUOTATION')).toBe(true);
    expect(types.has('DEBIT_NOTE')).toBe(true);
    expect(types.has('CREDIT_NOTE')).toBe(true);
  });
});
