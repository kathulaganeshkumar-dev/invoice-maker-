import { test, expect, Page } from '@playwright/test';
import fs from 'fs';

interface ErrorCollector {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: Array<{ url: string; status: number; method: string }>;
}

function attachCollectors(page: Page): ErrorCollector {
  const c: ErrorCollector = { consoleErrors: [], pageErrors: [], httpErrors: [] };
  page.on('console', (msg) => {
    if (msg.type() === 'error') c.consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => c.pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
      c.httpErrors.push({ url: res.url(), status: res.status(), method: res.request().method() });
    }
  });
  return c;
}

const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'ascii');
const XLSX_ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

test.describe.serial('Templates Download, Demo Data Backup & Live Restore E2E (Temp DB)', () => {
  const ADMIN_USER = 'br_admin';
  const ADMIN_PASS = 'BackupTest123!';
  let authToken = '';
  let companyId = '';
  let customerId = '';
  let productId = '';
  let downloadedBackupPath = '';

  test('1. Bootstrap admin, seed rich demo data including custom terms, and download ALL 7 Excel templates', async ({
    page,
    request,
    context,
  }) => {
    const errors = attachCollectors(page);
    await page.goto('/');
    await expect(page.getByText('CONNECTED', { exact: false })).toBeVisible();

    await page.getByPlaceholder('Administrator Name').fill('Backup QA Admin');
    await page.getByPlaceholder('EMP-001').fill('EMP-100');
    await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
    await page.getByPlaceholder('Minimum 6 characters').fill(ADMIN_PASS);
    await page.getByPlaceholder('Re-enter password').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();
    await expect(page.locator('button[type="submit"]')).not.toBeVisible({ timeout: 15_000 });

    authToken = await page.evaluate(
      () => sessionStorage.getItem('eim_auth_token') || localStorage.getItem('eim_persistent_auth_token') || ''
    );
    const headers = { Authorization: `Bearer ${authToken}` };

    // Create company & rich demo data
    const compRes = await request.post('/api/companies', {
      headers,
      data: {
        name: 'Demo Restore Corp',
        legal_name: 'Demo Restore Corp Pvt Ltd',
        gstin: '32ABCDE9876F1Z5',
        state: 'Kerala',
        state_code: '32',
        address: 'Marine Drive, Kochi',
      },
    });
    expect(compRes.status(), await compRes.text()).toBe(201);
    companyId = (await compRes.json()).id;

    // Add custom Terms & Conditions point (verifies missing table fix in createCompanyBackup!)
    const termRes = await request.post(`/api/companies/${companyId}/terms-points`, {
      headers,
      data: { text: 'Warranty valid for 24 months from invoice date.', doc_type: 'ALL' },
    });
    expect(termRes.status(), await termRes.text()).toBe(201);

    // Add Customer, Supplier, Product
    const custRes = await request.post(`/api/companies/${companyId}/customers`, {
      headers,
      data: { name: 'Restore Check Customer', gstin: '32ZZZXX1234A1Z1', state: 'Kerala', state_code: '32' },
    });
    expect(custRes.status()).toBe(201);
    customerId = (await custRes.json()).id;

    const supRes = await request.post(`/api/companies/${companyId}/suppliers`, {
      headers,
      data: { name: 'Restore Check Supplier', gstin: '27YYYXX1234B1Z2', state: 'Maharashtra', state_code: '27' },
    });
    expect(supRes.status()).toBe(201);
    const supplierId = (await supRes.json()).id;

    const prodRes = await request.post(`/api/companies/${companyId}/products`, {
      headers,
      data: {
        name: 'Demo Inverter 2KVA',
        item_type: 'PRODUCT',
        hsn_or_sac: '8504',
        unit: 'NOS',
        gst_rate: 18,
        sale_price: 12000,
        purchase_price: 9000,
        opening_stock: 10,
      },
    });
    expect(prodRes.status()).toBe(201);
    productId = (await prodRes.json()).id;

    // Add Quotation -> Convert -> Finalize Invoice -> Payment
    const qRes = await request.post(`/api/companies/${companyId}/quotations`, {
      headers,
      data: {
        customer_id: customerId,
        customer_name: 'Restore Check Customer',
        quotation_date: '2026-12-30',
        valid_until_date: '2027-01-30',
        items: [
          {
            item_id: productId,
            item_type: 'PRODUCT',
            item_name: 'Demo Inverter 2KVA',
            hsn_or_sac: '8504',
            unit: 'NOS',
            quantity: 1,
            unit_price: 12000,
            gst_rate: 18,
          },
        ],
      },
    });
    expect(qRes.status()).toBe(201);
    const quote = await qRes.json();

    const convRes = await request.post(`/api/companies/${companyId}/quotations/${quote.id}/convert-to-invoice`, {
      headers,
    });
    expect([200, 201]).toContain(convRes.status());
    const inv = await convRes.json();

    const finRes = await request.post(`/api/companies/${companyId}/invoices/${inv.id}/finalize`, { headers });
    expect(finRes.status()).toBe(200);

    const payRes = await request.post(`/api/companies/${companyId}/payments/customer`, {
      headers,
      data: {
        customerId,
        amount: 14160,
        paymentDate: '2026-12-30',
        paymentMethod: 'BANK_TRANSFER',
        allocations: [{ invoiceId: inv.id, amount: 14160 }],
      },
    });
    expect([200, 201]).toContain(payRes.status());

    // Navigate to dashboard (re-login only if session isn't already active in this page)
    await page.goto('/');
    const userInput = page.getByPlaceholder('Enter your username');
    if (await userInput.isVisible({ timeout: 2000 }).catch(() => false)) {
      await userInput.fill(ADMIN_USER);
      await page.getByPlaceholder('Enter your password').fill(ADMIN_PASS);
      await page.locator('button[type="submit"]').click();
    }
    await expect(page.getByText('Executive Financial Dashboard')).toBeVisible({ timeout: 15_000 });

    const dismissBtn = page.getByRole('button', { name: /Dismiss for today/i });
    if (await dismissBtn.isVisible().catch(() => false)) await dismissBtn.click();

    await page.getByRole('button', { name: /^Excel Import\/Export$/i }).click();
    const templateLinks = page.locator('a:has-text("Template")');
    const count = await templateLinks.count();
    expect(count).toBe(7);

    // Strip target="_blank" temporarily or listen on context download event so Chromium downloads all 7 cleanly
    for (let i = 0; i < count; i++) {
      const href = await templateLinks.nth(i).getAttribute('href');
      expect(href, `Template link ${i} missing href`).toBeTruthy();
      expect(href, `Template link ${i} missing token=`).toContain('token=');

      const dlPromise = context.waitForEvent('page').catch(() => null);
      const res = await request.get(href!);
      expect(res.status(), `Template download ${href} failed`).toBe(200);
      expect(res.headers()['content-type']).toContain('spreadsheetml.sheet');
      const buf = await res.body();
      expect(buf.length).toBeGreaterThan(1000);
      expect(buf.subarray(0, 4).equals(XLSX_ZIP_MAGIC), `Template ${href} is not a valid XLSX file`).toBe(true);
      const popup = await Promise.race([dlPromise, new Promise<null>((r) => setTimeout(() => r(null), 50))]);
      if (popup) await popup.close();
    }

    // Verify a restricted employee (without reports.export!) can ALSO download templates
    const empRes = await request.post('/api/employees', {
      headers,
      data: {
        full_name: 'Template Staff',
        employee_code: 'EMP-101',
        username: 'tpl_staff',
        password: 'StaffPassword123!',
        role: 'EMPLOYEE',
        status: 'ACTIVE',
      },
    });
    expect(empRes.status()).toBe(201);
    const staffLogin = await request.post('/api/auth/login', {
      data: { username: 'tpl_staff', password: 'StaffPassword123!' },
    });
    expect(staffLogin.status()).toBe(200);
    const staffToken = (await staffLogin.json()).token;
    const staffTpl = await request.get(`/api/export/template/customers?token=${encodeURIComponent(staffToken)}`);
    expect(staffTpl.status(), 'Restricted employee should be able to download blank template').toBe(200);

    // Unused var suppression check
    expect(supplierId).toBeTruthy();
    expect(errors.httpErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });

  test('2. Create Backup, Run Auto-Backup, Download valid .sqlite3, Delete Demo Data, Restore from Snapshot & Upload', async ({
    page,
    request,
  }) => {
    const errors = attachCollectors(page);
    const headers = { Authorization: `Bearer ${authToken}` };

    // Auto-accept confirm/alert dialogs
    page.on('dialog', async (dialog) => {
      await dialog.accept();
    });

    await page.goto('/');
    await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
    await page.getByPlaceholder('Enter your password').fill(ADMIN_PASS);
    await page.locator('button[type="submit"]').click();
    await expect(page.getByText('Executive Financial Dashboard')).toBeVisible({ timeout: 15_000 });
    const dismissBtn = page.getByRole('button', { name: /Dismiss for today/i });
    if (await dismissBtn.isVisible().catch(() => false)) await dismissBtn.click();

    await page.getByRole('button', { name: /^Backup & Restore$/i }).click();
    await expect(page.getByText(/Saved Backups for Demo Restore Corp/i)).toBeVisible();

    // 1. Click "Create Backup Now"
    await page.getByRole('button', { name: 'Create Backup Now' }).click();
    await expect(page.getByText(/Company backup created/i)).toBeVisible({ timeout: 15_000 });

    // 2. Click "Download" and verify it downloads a real SQLite3 file
    const downloadPromise = page.waitForEvent('download');
    await page.locator('a:has-text("Download")').first().click();
    const download = await downloadPromise;
    downloadedBackupPath = (await download.path())!;
    expect(download.suggestedFilename()).toMatch(/\.sqlite3$/i);
    const backupBytes = fs.readFileSync(downloadedBackupPath);
    expect(backupBytes.length).toBeGreaterThan(10_000);
    expect(backupBytes.subarray(0, 16).equals(SQLITE_MAGIC)).toBe(true);

    // 3. Click "Run Backup Now" (Auto-Backup) and verify auto_company_ file appears
    const autoBtn = page.getByRole('button', { name: /Run (Auto-)?Backup Now/i }).first();
    if (await autoBtn.isVisible().catch(() => false)) {
      await autoBtn.click();
      await expect(page.getByText(/auto_company_/i).first()).toBeVisible({ timeout: 15_000 });
    }

    // 4. Delete Demo Customer from DB to prove restore actually restores lost data!
    const delCust = await request.delete(`/api/companies/${companyId}/customers/${customerId}`, { headers });
    expect([200, 204]).toContain(delCust.status());
    const afterDelList = await (await request.get(`/api/companies/${companyId}/customers`, { headers })).json();
    expect(afterDelList.length).toBe(0);

    // Also delete our custom terms point to verify missing-table fix!
    const termsBefore = await (await request.get(`/api/companies/${companyId}/terms-points`, { headers })).json();
    const customTerm = termsBefore.find((tp: any) => String(tp.text || '').includes('Warranty valid for 24 months'));
    expect(customTerm).toBeTruthy();
    await request.delete(`/api/companies/${companyId}/terms-points/${customTerm.id}`, { headers });
    const termsAfterDel = await (await request.get(`/api/companies/${companyId}/terms-points`, { headers })).json();
    expect(termsAfterDel.some((t: any) => t.text.includes('Warranty valid for 24 months'))).toBe(false);

    // 5. Restore from Saved Snapshot via UI button!
    const restoreBtns = page.getByRole('button', { name: 'Restore Snapshot' });
    await restoreBtns.first().click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('Executive Financial Dashboard').or(page.getByPlaceholder('Enter your username'))).toBeVisible({ timeout: 15_000 });

    // Verify customer AND custom terms point AND invoice AND payment are ALL restored!
    const restoredCusts = await (await request.get(`/api/companies/${companyId}/customers`, { headers })).json();
    expect(restoredCusts.length).toBe(1);
    expect(restoredCusts[0].name).toBe('Restore Check Customer');

    const restoredTerms = await (await request.get(`/api/companies/${companyId}/terms-points`, { headers })).json();
    expect(restoredTerms.some((t: any) => t.text.includes('Warranty valid for 24 months'))).toBe(true);

    const restoredInvs = await (await request.get(`/api/companies/${companyId}/invoices`, { headers })).json();
    expect(restoredInvs.length).toBe(1);
    expect(Number(restoredInvs[0].grand_total)).toBeCloseTo(14160, 2);

    const restoredPays = await (await request.get(`/api/companies/${companyId}/payments/customer`, { headers })).json();
    expect(restoredPays.length).toBe(1);

    // 6. Delete customer again & test "Upload & Restore Backup" using the downloaded .sqlite3 file!
    await request.delete(`/api/companies/${companyId}/customers/${restoredCusts[0].id}`, { headers });
    const zeroCusts = await (await request.get(`/api/companies/${companyId}/customers`, { headers })).json();
    expect(zeroCusts.length).toBe(0);

    // Re-login if reload cleared sessionStorage
    if (await page.getByPlaceholder('Enter your username').isVisible().catch(() => false)) {
      await page.getByPlaceholder('Enter your username').fill(ADMIN_USER);
      await page.getByPlaceholder('Enter your password').fill(ADMIN_PASS);
      await page.locator('button[type="submit"]').click();
      await expect(page.getByText('Executive Financial Dashboard')).toBeVisible({ timeout: 15_000 });
    }
    const dismiss2 = page.getByRole('button', { name: /Dismiss for today/i });
    if (await dismiss2.isVisible().catch(() => false)) await dismiss2.click();

    await page.getByRole('button', { name: /^Backup & Restore$/i }).click();
    const fileInput = page.locator('input[type="file"][accept*=".sqlite3"]');
    await fileInput.setInputFiles(downloadedBackupPath);

    await page.waitForTimeout(2500);
    await page.waitForLoadState('networkidle');

    // Verify customer is restored again from the uploaded file!
    const reRestoredCusts = await (await request.get(`/api/companies/${companyId}/customers`, { headers })).json();
    expect(reRestoredCusts.length).toBe(1);
    expect(reRestoredCusts[0].name).toBe('Restore Check Customer');

    expect(errors.httpErrors).toEqual([]);
    expect(errors.pageErrors).toEqual([]);
  });
});
